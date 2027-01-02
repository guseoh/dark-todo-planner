import { useEffect, useState, type FormEvent } from "react";
import { Trash2 } from "lucide-react";
import { api, jsonBody } from "../../lib/api/client";
import { formatKoreanDate } from "../../lib/date";

type ApiToken = { id: string; name: string; scope: "READ" | "ADD"; createdAt: string; expiresAt: string; lastUsedAt: string | null };
const scopeLabel = { READ: "오늘 할 일 읽기", ADD: "읽기 + 추가" };
const messageOf = (error: unknown) => error instanceof Error ? error.message : "요청을 처리하지 못했습니다.";
const day = (value: string) => formatKoreanDate(new Date(value), "yyyy.M.d");

export function ApiTokenCard() {
  const [tokens, setTokens] = useState<ApiToken[] | null>(null);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<ApiToken["scope"]>("READ");
  const [days, setDays] = useState("90");
  const [command, setCommand] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    let live = true;
    void api<{ tokens: ApiToken[] }>("/api/api-tokens").then((result) => { if (live) setTokens(result.tokens); })
      .catch(() => { if (live) setStatus("연결 토큰을 불러오지 못했습니다."); });
    return () => { live = false; };
  }, []);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setStatus("");
    try {
      const result = await api<{ token: string; url: string; tokens: ApiToken[] }>("/api/api-tokens", { method: "POST", ...jsonBody({ name, scope, days: Number(days) }) });
      setTokens(result.tokens);
      setCommand(`claude mcp add --transport http tern ${result.url} --header "Authorization: Bearer ${result.token}"`);
      setName("");
      setStatus("토큰을 만들었습니다. 아래 명령은 지금만 볼 수 있습니다.");
    } catch (error) { setStatus(messageOf(error)); } finally { setBusy(false); }
  };
  const revoke = async (token: ApiToken) => {
    if (busy) return;
    setBusy(true);
    setStatus("");
    try {
      setTokens((await api<{ tokens: ApiToken[] }>(`/api/api-tokens/${token.id}`, { method: "DELETE" })).tokens);
      setCommand("");
      setStatus(`“${token.name}” 토큰을 폐기했습니다.`);
    } catch (error) { setStatus(messageOf(error)); } finally { setBusy(false); }
  };

  return <section className="app-card space-y-3 p-4 sm:p-5" aria-labelledby="api-token-title">
    <h3 id="api-token-title" className="text-base font-semibold">AI 도구 연결(MCP)</h3>
    <p className="text-xs text-ui-muted">Claude Code 같은 도구가 오늘 할 일을 읽거나 새 할 일을 추가하게 합니다. 기존 할 일을 고치거나 지울 수는 없고, 메모와 기록은 보내지 않습니다. 읽은 할 일 제목은 연결한 도구로 전달됩니다.</p>
    {tokens?.length ? <ul className="divide-y divide-ui-divider">
      {tokens.map((token) => <li key={token.id} className="flex items-center gap-2 py-2 text-sm">
        <span className="min-w-0 flex-1 truncate">{token.name} <span className="text-xs text-ui-muted">{scopeLabel[token.scope]} · {Date.parse(token.expiresAt) <= Date.now() ? "만료됨" : `${day(token.expiresAt)}까지`} · {token.lastUsedAt ? `최근 사용 ${day(token.lastUsedAt)}` : "사용 안 함"}</span></span>
        <button type="button" className="icon-btn" aria-label={`${token.name} 토큰 폐기`} title="폐기" disabled={busy} onClick={() => void revoke(token)}><Trash2 size={15} /></button>
      </li>)}
    </ul> : null}
    {command ? <div className="space-y-2">
      <label className="block text-xs">Claude Code 연결 명령(토큰 포함)<input className="field mt-1 font-mono text-xs" value={command} readOnly onFocus={(event) => event.currentTarget.select()} /></label>
      <button type="button" className="btn-secondary text-xs" onClick={() => {
        void navigator.clipboard.writeText(command).then(() => setStatus("명령을 복사했습니다."), () => setStatus("위 입력란에서 명령을 복사하세요."));
      }}>명령 복사</button>
    </div> : null}
    <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => void create(event)}>
      <label className="min-w-40 flex-1 text-xs">이름<input className="field mt-1" value={name} maxLength={60} required onChange={(event) => setName(event.target.value)} placeholder="Claude Code" /></label>
      <label className="text-xs">권한<select className="field mt-1" value={scope} onChange={(event) => setScope(event.target.value as ApiToken["scope"])}>
        <option value="READ">{scopeLabel.READ}</option><option value="ADD">{scopeLabel.ADD}</option></select></label>
      <label className="text-xs">유효 기간<select className="field mt-1" value={days} onChange={(event) => setDays(event.target.value)}>
        <option value="30">30일</option><option value="90">90일</option><option value="365">1년</option></select></label>
      <button type="submit" className="btn-primary text-xs" disabled={busy || !name.trim()}>토큰 만들기</button>
    </form>
    {status ? <p role="status" className="text-xs text-ui-secondary">{status}</p> : null}
  </section>;
}
