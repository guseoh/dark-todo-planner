import { useEffect, useMemo, useState } from "react";
import type ICAL from "ical.js";
import { api } from "../lib/api/client";
import type { ExternalCalendar, ExternalEvent } from "../lib/externalEvents";

/** Sent when calendars are added or removed in settings. */
export const EXTERNAL_CALENDARS_CHANGED = "tern:external-calendars-changed";

const FRESH_MS = 10 * 60_000;
type Loaded = { calendar: ExternalCalendar; events: ICAL.Event[] };
/** Kept in memory only, so other people's events never reach disk. */
let cache: { at: number; loaded: Loaded[]; failed: string[] } | null = null;
const reset = () => { cache = null; };
window.addEventListener(EXTERNAL_CALENDARS_CHANGED, reset);
window.addEventListener("auth:unauthorized", reset);

async function load() {
  const { calendars } = await api<{ calendars: ExternalCalendar[] }>("/api/external-calendars");
  const failed: string[] = [];
  if (!calendars.length) return { at: Date.now(), loaded: [], failed };
  const { parseCalendar } = await import("../lib/externalEvents");
  const loaded = await Promise.all(calendars.map(async (calendar) => {
    try { return { calendar, events: parseCalendar((await api<{ ics: string }>(`/api/external-calendars/${calendar.id}/ics`)).ics) }; }
    catch { failed.push(calendar.name); return null; }
  }));
  return { at: Date.now(), loaded: loaded.filter((item): item is Loaded => item !== null), failed };
}

export type CalendarEvent = ExternalEvent & { calendar: ExternalCalendar };

/** Read-only events from subscribed calendars that overlap the range. */
export function useExternalEvents(from: Date, to: Date, enabled: boolean) {
  const [data, setData] = useState(cache);
  const [expand, setExpand] = useState<typeof import("../lib/externalEvents").eventsBetween | null>(null);
  const fromMs = from.getTime();
  const toMs = to.getTime();

  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    const refresh = async () => {
      if (!cache || Date.now() - cache.at >= FRESH_MS) {
        try { cache = await load(); } catch { return; /* The planner itself does not depend on other calendars. */ }
      }
      if (!live) return;
      setData(cache);
      if (cache.loaded.length) {
        const { eventsBetween } = await import("../lib/externalEvents");
        if (live) setExpand(() => eventsBetween);
      }
    };
    void refresh();
    const handle = window.setInterval(() => void refresh(), FRESH_MS);
    return () => { live = false; window.clearInterval(handle); };
  }, [enabled, fromMs]);

  const events = useMemo<CalendarEvent[]>(() => !expand || !data ? [] : data.loaded
    .flatMap(({ calendar, events: source }) => expand(source, new Date(fromMs), new Date(toMs)).map((event) => ({ ...event, calendar }))), [data, expand, fromMs, toMs]);
  return { events, failed: data?.failed ?? [] };
}
