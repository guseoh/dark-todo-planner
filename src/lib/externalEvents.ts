import ICAL from "ical.js";

export type ExternalCalendar = { id: string; name: string; color: string; host: string };
export type ExternalEvent = { key: string; title: string; start: Date; end: Date; allDay: boolean; location: string };

/** Stops a malformed or very old recurrence from blocking the screen. */
const MAX_OCCURRENCES = 20_000;

export function parseCalendar(ics: string): ICAL.Event[] {
  const root = new ICAL.Component(ICAL.parse(ics));
  for (const zone of root.getAllSubcomponents("vtimezone")) ICAL.TimezoneService.register(zone);
  return root.getAllSubcomponents("vevent")
    .map((component) => new ICAL.Event(component))
    // Changed occurrences belong to their series; one without a series in the file stands alone.
    .filter((event, _, all) => !event.isRecurrenceException() || !all.some((other) => other.uid === event.uid && !other.isRecurrenceException()));
}

const isShown = (event: ICAL.Event) => String(event.component.getFirstPropertyValue("status") ?? "").toUpperCase() !== "CANCELLED";

/** Occurrences that overlap the range, in start order. A broken event is skipped so the rest stay visible. */
export function eventsBetween(events: ICAL.Event[], from: Date, to: Date): ExternalEvent[] {
  const result: ExternalEvent[] = [];
  const add = (event: ICAL.Event, startTime: ICAL.Time, endTime: ICAL.Time) => {
    const start = startTime.toJSDate();
    const end = endTime.toJSDate();
    // An event without a length still marks a moment.
    if (start >= to || (end <= from && !(end.getTime() === start.getTime() && start >= from)) || !isShown(event)) return;
    result.push({ key: `${event.uid}:${start.getTime()}`, title: event.summary || "제목 없는 일정", start, end, allDay: startTime.isDate, location: event.location || "" });
  };
  for (const event of events) {
    try {
      if (!event.isRecurring()) { add(event, event.startDate, event.endDate); continue; }
      // Exceptions may move an occurrence into the range from anywhere, so they are checked on their own.
      const moved = Object.values(event.exceptions);
      for (const exception of moved) add(exception, exception.startDate, exception.endDate);
      const replaced = new Set(moved.map((exception) => exception.recurrenceId.toJSDate().getTime()));
      const length = event.endDate.toJSDate().getTime() - event.startDate.toJSDate().getTime();
      const iterator = event.iterator();
      for (let count = 0; count < MAX_OCCURRENCES; count += 1) {
        const next = iterator.next();
        if (!next) break;
        const start = next.toJSDate();
        if (start >= to) break;
        if (start.getTime() + length < from.getTime() || replaced.has(start.getTime())) continue;
        const details = event.getOccurrenceDetails(next);
        add(event, details.startDate, details.endDate);
      }
    } catch { /* One unreadable event must not hide the calendar. */ }
  }
  return result.sort((a, b) => a.start.getTime() - b.start.getTime());
}
