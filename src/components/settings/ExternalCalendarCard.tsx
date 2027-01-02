import { useEffect, useState, type FormEvent } from "react";
import { Trash2 } from "lucide-react";
import { EXTERNAL_CALENDARS_CHANGED } from "../../hooks/useExternalEvents";
import { api, jsonBody } from "../../lib/api/client";
import type { ExternalCalendar } from "../../lib/externalEvents";

const COLORS = ["#a78bfa", "#38bdf8", "#f472b6", "#fbbf24", "#34d399"];
const messageOf = (error: unknown) => error instanceof Error ? error.message : "요청을 처리하지 못했습니다.";

export function ExternalCalendarCard() {
  const [calendars, setCalendars] = useState<ExternalCalendar[] | null>(null);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    let live = true;
    void api<{ calendars: ExternalCalendar[] }>("/api/external-calendars").then((result) => { if (live) setCalendars(result.calendars); })
      .catch(() => { if (live) setStatus("등록한 캘린더를 불러오지 못했습니다."); });
    return () => { live = false; };
  }, []);

  const change = async (request: () => Promise<{ calendars: ExternalCalendar[] }>, done: string) => {
    if (busy) return false;
    setBusy(true);
    setStatus("");
    try {
      setCalendars((await request()).calendars);
      window.dispatchEvent(new Event(EXTERNAL_CALENDARS_CHANGED));
      setStatus(done);
      return true;
    } catch (error) { setStatus(messageOf(error)); return false; } finally { setBusy(false); }
  };
  const add = async (event: FormEvent) => {
    event.preventDefault();
    const color = COLORS.find((value) => !calendars?.some((calendar) => calendar.color === value)) ?? COLORS[0];
    if (await change(() => api("/api/external-calendars", { method: "POST", ...jsonBody({ name, url, color }) }), "캘린더를 등록했습니다. 주간 시간표에 겹쳐 표시합니다.")) {
      setName("");
      setUrl("");
    }
  };

  return <section className="app-card space-y-3 p-4 sm:p-5" aria-labelledby="external-calendar-title">
    <h3 id="external-calendar-title" className="text-base font-semibold">외부 캘린더 겹쳐 보기</h3>
    <p className="text-xs text-ui-muted">Google·Outlook 캘린더의 비공개 iCal 주소를 등록하면 일정이 주간 시간표에 읽기 전용으로 보입니다. 주소는 암호화해 저장하고 다시 보여주지 않으며, JSON 백업에는 넣지 않습니다.</p>
    {calendars?.length ? <ul className="divide-y divide-ui-divider">
      {calendars.map((calendar) => <li key={calendar.id} className="flex items-center gap-2 py-2 text-sm">
        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: calendar.color }} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">{calendar.name} <span className="text-xs text-ui-muted">{calendar.host}</span></span>
        <button type="button" className="icon-btn" aria-label={`${calendar.name} 등록 해제`} title="등록 해제" disabled={busy}
          onClick={() => void change(() => api(`/api/external-calendars/${calendar.id}`, { method: "DELETE" }), "캘린더 등록을 해제했습니다.")}><Trash2 size={15} /></button>
      </li>)}
    </ul> : null}
    {calendars && calendars.length < COLORS.length ? <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => void add(event)}>
      <label className="w-40 text-xs">이름<input className="field mt-1" value={name} maxLength={60} required onChange={(event) => setName(event.target.value)} placeholder="회사 일정" /></label>
      <label className="min-w-64 flex-1 text-xs">iCal 주소<input className="field mt-1" type="password" autoComplete="off" value={url} maxLength={2000} required
        onChange={(event) => setUrl(event.target.value)} placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" /></label>
      <button type="submit" className="btn-primary text-xs" disabled={busy || !name.trim() || !url.trim()}>{busy ? "확인 중…" : "등록"}</button>
    </form> : null}
    {status ? <p role="status" className="text-xs text-ui-secondary">{status}</p> : null}
  </section>;
}
