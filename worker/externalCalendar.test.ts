import { describe, expect, it, vi } from "vitest";
import { fetchCalendar, MAX_ICS_BYTES, openUrl, parseCalendarUrl, sealUrl } from "./externalCalendar";

const url = new URL("https://calendar.example.com/private/basic.ics");
const respond = (body: BodyInit | null, init?: ResponseInit) => vi.fn(async () => new Response(body, init)) as unknown as typeof fetch;

describe("external calendar address", () => {
  it("accepts public HTTPS and webcal addresses", () => {
    expect(parseCalendarUrl("webcal://p01-caldav.icloud.com/published/2/abc").href).toBe("https://p01-caldav.icloud.com/published/2/abc");
    expect(parseCalendarUrl(" https://calendar.google.com/calendar/ical/x/basic.ics#top ").hash).toBe("");
  });
  it.each(["http://calendar.example.com/a.ics", "https://127.0.0.1/a.ics", "https://0x7f000001/a.ics", "https://[::1]/a.ics", "https://localhost/a.ics",
    "https://db.internal/a.ics", "https://printer.local./a.ics", "https://user:pw@example.com/a.ics", "https://example.com:8443/a.ics", "file:///etc/passwd", "nope"])("rejects %s", (value) => {
    expect(() => parseCalendarUrl(value)).toThrow();
  });
});

describe("external calendar fetch", () => {
  it("returns calendar text without following redirects", async () => {
    const fetcher = respond("BEGIN:VCALENDAR\r\nEND:VCALENDAR");
    await expect(fetchCalendar(url, fetcher)).resolves.toContain("BEGIN:VCALENDAR");
    expect(fetcher).toHaveBeenCalledWith(url.href, expect.objectContaining({ redirect: "manual" }));
  });
  it("refuses redirects, errors, other content, and oversized bodies", async () => {
    await expect(fetchCalendar(url, respond(null, { status: 302, headers: { Location: "https://10.0.0.1/" } }))).rejects.toThrow("다른 주소");
    await expect(fetchCalendar(url, respond("no", { status: 404 }))).rejects.toThrow("404");
    await expect(fetchCalendar(url, respond("<html></html>"))).rejects.toThrow("ICS");
    await expect(fetchCalendar(url, respond(`BEGIN:VCALENDAR${"x".repeat(MAX_ICS_BYTES)}`))).rejects.toThrow("2MB");
    await expect(fetchCalendar(url, vi.fn(async () => { throw new TypeError("https://calendar.example.com/private failed"); }) as unknown as typeof fetch)).rejects.toThrow("연결하지 못했습니다");
  });
});

describe("sealed address", () => {
  it("only opens with the same secret", async () => {
    const sealed = await sealUrl(url.href, "a".repeat(32));
    expect(sealed).not.toContain("calendar");
    await expect(openUrl(sealed, "a".repeat(32))).resolves.toBe(url.href);
    await expect(openUrl(sealed, "b".repeat(32))).rejects.toThrow("다시 등록");
  });
});
