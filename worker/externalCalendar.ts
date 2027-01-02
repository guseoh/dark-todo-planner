export const MAX_ICS_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const PRIVATE_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home", ".arpa", ".test", ".invalid"];

export class ExternalCalendarError extends Error {}

/**
 * Accepts public HTTPS addresses only. Workers cannot reach a private network, so this mainly keeps
 * mistakes and odd addresses out; redirects are refused when fetching for the same reason.
 */
export function parseCalendarUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value.trim().replace(/^webcals?:/i, "https:")); } catch { throw new ExternalCalendarError("올바른 캘린더 주소를 입력해 주세요."); }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (url.protocol !== "https:") throw new ExternalCalendarError("https로 시작하는 캘린더 주소만 사용할 수 있습니다.");
  if (url.username || url.password || url.port || !host.includes(".") || host.startsWith("[")
    || /^[\d.]+$/.test(host) || PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw new ExternalCalendarError("공개된 인터넷 캘린더 주소만 사용할 수 있습니다.");
  }
  url.hash = "";
  return url;
}

async function readLimited(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_ICS_BYTES) {
      await reader.cancel();
      throw new ExternalCalendarError("캘린더가 너무 큽니다. 2MB 이하만 불러올 수 있습니다.");
    }
    text += decoder.decode(value, { stream: true });
  }
}

export async function fetchCalendar(url: URL, fetcher: typeof fetch = fetch): Promise<string> {
  let text: string;
  try {
    const response = await fetcher(url.href, { redirect: "manual", headers: { Accept: "text/calendar" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.status >= 300 && response.status < 400) throw new ExternalCalendarError("다른 주소로 이동하는 캘린더는 지원하지 않습니다. 최종 주소를 입력해 주세요.");
    if (!response.ok) throw new ExternalCalendarError(`캘린더 서버가 요청을 거절했습니다(${response.status}).`);
    text = await readLimited(response);
  } catch (error) {
    if (error instanceof ExternalCalendarError) throw error;
    throw new ExternalCalendarError("캘린더 서버에 연결하지 못했습니다.");
  }
  if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text)) throw new ExternalCalendarError("캘린더(ICS) 형식이 아닙니다.");
  return text;
}

const encoder = new TextEncoder();
const toHex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const fromHex = (value: string) => Uint8Array.from(value.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
const sealingKey = async (secret: string) => crypto.subtle.importKey("raw",
  await crypto.subtle.digest("SHA-256", encoder.encode(`external-calendar\u0000${secret}`)), "AES-GCM", false, ["encrypt", "decrypt"]);

/** A secret calendar address opens the whole calendar, so D1 and its SQL backups only hold it encrypted. */
export async function sealUrl(url: string, secret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await sealingKey(secret), encoder.encode(url));
  return `${toHex(iv)}.${toHex(new Uint8Array(data))}`;
}

export async function openUrl(sealed: string, secret: string): Promise<string> {
  const [iv, data] = sealed.split(".");
  try {
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromHex(iv) }, await sealingKey(secret), fromHex(data ?? "")));
  } catch { throw new ExternalCalendarError("저장된 주소를 읽지 못했습니다. 캘린더를 지우고 다시 등록해 주세요."); }
}
