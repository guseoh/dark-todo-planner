import { describe, expect, it } from "vitest";
import { eventsBetween, parseCalendar } from "./externalEvents";

const calendar = (...events: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//KO",
  "BEGIN:VTIMEZONE", "TZID:America/New_York",
  "BEGIN:STANDARD", "DTSTART:20071104T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "END:STANDARD",
  "BEGIN:DAYLIGHT", "DTSTART:20070311T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "END:DAYLIGHT", "END:VTIMEZONE",
  ...events.flatMap((event) => ["BEGIN:VEVENT", ...event.trim().split("\n").map((line) => line.trim()), "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
const from = new Date("2027-01-04T00:00:00Z");
const to = new Date("2027-01-11T00:00:00Z");
const read = (...events: string[]) => eventsBetween(parseCalendar(calendar(...events)), from, to);
const starts = (...events: string[]) => read(...events).map((event) => `${event.start.toISOString()} ${event.title}`);

describe("external calendar events", () => {
  it("reads UTC and zoned times", () => {
    expect(starts("UID:a\nDTSTART:20270105T010000Z\nDTEND:20270105T020000Z\nSUMMARY:회의", "UID:b\nDTSTART;TZID=America/New_York:20270105T090000\nDTEND;TZID=America/New_York:20270105T100000\nSUMMARY:콜"))
      .toEqual(["2027-01-05T01:00:00.000Z 회의", "2027-01-05T14:00:00.000Z 콜"]);
  });

  it("expands a series with removed, moved, and cancelled occurrences", () => {
    expect(starts("UID:s\nDTSTART:20260105T010000Z\nDTEND:20260105T013000Z\nRRULE:FREQ=DAILY\nEXDATE:20270106T010000Z\nSUMMARY:스탠드업",
      "UID:s\nRECURRENCE-ID:20270107T010000Z\nDTSTART:20270107T050000Z\nDTEND:20270107T053000Z\nSUMMARY:스탠드업(이동)",
      "UID:s\nRECURRENCE-ID:20270108T010000Z\nDTSTART:20270108T010000Z\nDTEND:20270108T013000Z\nSTATUS:CANCELLED\nSUMMARY:스탠드업",
      "UID:s\nRECURRENCE-ID:20270120T010000Z\nDTSTART:20270110T090000Z\nDTEND:20270110T093000Z\nSUMMARY:당겨진 스탠드업"))
      .toEqual(["2027-01-04T01:00:00.000Z 스탠드업", "2027-01-05T01:00:00.000Z 스탠드업", "2027-01-07T05:00:00.000Z 스탠드업(이동)",
        "2027-01-09T01:00:00.000Z 스탠드업", "2027-01-10T01:00:00.000Z 스탠드업", "2027-01-10T09:00:00.000Z 당겨진 스탠드업"]);
  });

  it("marks all-day events and keeps their exclusive end", () => {
    const [event] = read("UID:d\nDTSTART;VALUE=DATE:20270105\nDTEND;VALUE=DATE:20270107\nSUMMARY:휴가");
    expect(event.allDay).toBe(true);
    expect([event.start.getDate(), event.end.getDate()]).toEqual([5, 7]);
  });

  it("includes events that began before the range and leaves out ones that ended", () => {
    expect(starts("UID:x\nDTSTART:20270103T230000Z\nDTEND:20270104T010000Z\nSUMMARY:걸침", "UID:y\nDTSTART:20270103T220000Z\nDTEND:20270104T000000Z\nSUMMARY:끝남")).toEqual(["2027-01-03T23:00:00.000Z 걸침"]);
  });
});
