import { useEffect, useState } from "react";
import { api, jsonBody } from "../../lib/api/client";

type Feed = { rotatedAt: string; includeTimeEntries: boolean };

export function CalendarFeedCard() {
  const [feed, setFeed] = useState<Feed | null>();
  const [url, setUrl] = useState("");
  const [includeTimeEntries, setIncludeTimeEntries] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  useEffect(() => {
    let live = true;
    void api<{ feed: Feed | null }>("/api/calendar/feed").then((result) => {
      if (!live) return;
      setFeed(result.feed);
      setIncludeTimeEntries(result.feed?.includeTimeEntries ?? false);
    }).catch(() => { if (live) setStatus("캘린더 구독 상태를 확인하지 못했습니다."); });
    return () => { live = false; };
  }, []);
  const changeFeed = async (revoke: boolean) => {
    if (busy) return;
    setBusy(true);
    setStatus("");
    try {
      if (revoke) {
        await api("/api/calendar/feed", { method: "DELETE" });
        setUrl("");
        setFeed(null);
        setStatus("구독 링크를 폐기했습니다.");
      } else {
        const result = await api<{ url: string; feed: Feed }>("/api/calendar/feed", { method: "POST", ...jsonBody({ includeTimeEntries }) });
        setFeed(result.feed);
        setUrl(result.url);
        setStatus("새 구독 링크를 만들었습니다.");
      }
    } catch { setStatus("구독 링크를 변경하지 못했습니다."); }
    finally { setBusy(false); }
  };
  return <section className="app-card space-y-3 p-4 sm:p-5" aria-labelledby="calendar-feed-title">
    <h3 id="calendar-feed-title" className="text-base font-semibold">읽기 전용 캘린더 구독</h3>
    <p className="text-xs text-ui-muted">링크를 가진 사람이나 캘린더 앱은 일정, 마감일과 우선순위를 볼 수 있습니다. 링크를 새로 발급하면 기존 구독은 중지됩니다.</p>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={includeTimeEntries} disabled={busy}
      onChange={(event) => setIncludeTimeEntries(event.target.checked)} />실측 시간 기록도 포함</label>
    {url ? <label className="block text-xs">구독 링크<input className="field mt-1" value={url} readOnly onFocus={(event) => event.currentTarget.select()} /></label> : null}
    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn-primary text-xs" disabled={busy || feed === undefined} onClick={() => void changeFeed(false)}>{feed ? "링크 재발급" : "구독 링크 만들기"}</button>
      {url ? <button type="button" className="btn-secondary text-xs" onClick={() => {
        void navigator.clipboard.writeText(url).then(() => setStatus("구독 링크를 복사했습니다."), () => setStatus("위 입력란에서 구독 링크를 복사하세요."));
      }}>링크 복사</button> : null}
      {feed ? <button type="button" className="btn-secondary text-xs text-danger" disabled={busy} onClick={() => void changeFeed(true)}>링크 폐기</button> : null}
    </div>
    {status ? <p role="status" className="text-xs text-ui-secondary">{status}</p> : null}
  </section>;
}
