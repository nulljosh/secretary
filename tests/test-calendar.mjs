import test from "node:test";
import assert from "node:assert/strict";
import { busyBlocks, calendarCommand, calendarText, calendarFor } from "../src/calendar.ts";
const ev = (...l) => ["BEGIN:VEVENT", ...l, "END:VEVENT"].join("\r\n"), cal = (...e) => ["BEGIN:VCALENDAR", ...e, "END:VCALENDAR"].join("\r\n");
const V = "TZID=America/Vancouver", now = Date.parse("2027-01-11T18:00:00Z"); // Monday 11 a.m.
const at = (ics, days) => busyBlocks(ics, now, days).map((b) => `${new Date(b.day * 864e5).toISOString().slice(5, 10)} ${b.from / 60}-${b.to / 60}`);

test("repeats, zones, moved and skipped dates land where they should", () => {
  assert.deepEqual(at(cal(ev("UID:1", `DTSTART;${V}:20270105T130000`, `DTEND;${V}:20270105T155000`, "RRULE:FREQ=WEEKLY;UNTIL=20270414T065959Z")), 10).map((x) => x.slice(0, 8)), ["01-12 13", "01-19 13"]);
  assert.deepEqual(at(cal(ev("UID:1", "DTSTART:20270112T010000Z", "DTEND:20270112T020000Z"))), ["01-11 18-19"]); // UTC. BC stays on daylight time all year
  assert.deepEqual(at(cal(ev("UID:1", "DTSTART;TZID=America/Toronto:20270112T120000", "DTEND;TZID=America/Toronto:20270112T130000"))), ["01-12 10-11"]);
  assert.deepEqual(at(cal(ev("UID:1", `DTSTART;${V}:20270104T090000`, `DTEND;${V}:20270104T100000`, "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE"))), ["01-18 9-10", "01-20 9-10"]);
  assert.deepEqual(at(cal(ev("UID:1", `DTSTART;${V}:20270110T090000`, `DTEND;${V}:20270110T100000`, "RRULE:FREQ=DAILY;COUNT=4", `EXDATE;${V}:20270112T090000`))), ["01-11 9-10", "01-13 9-10"]);
  assert.deepEqual(at(cal(ev("UID:1", `DTSTART;${V}:20261208T090000`, `DTEND;${V}:20261208T100000`, "RRULE:FREQ=MONTHLY;BYDAY=2TU"))), ["01-12 9-10"]);
  assert.deepEqual(at(cal(ev("UID:1", `DTSTART;${V}:20270105T090000`, `DTEND;${V}:20270105T100000`, "RRULE:FREQ=WEEKLY"), ev("UID:1", `RECURRENCE-ID;${V}:20270112T090000`, `DTSTART;${V}:20270113T110000`, `DTEND;${V}:20270113T120000`))), ["01-13 11-12", "01-19 9-10"]);
  assert.deepEqual(at(cal(ev("UID:1", `DTSTART;${V}:20270111T220000`, `DTEND;${V}:20270112T020000`))), ["01-11 22-24", "01-12 0-2"]);
});

test("birthdays, free time and cancelled things don't make him busy", () => {
  assert.deepEqual(at(cal(ev("DTSTART;VALUE=DATE:20270112", "DTEND;VALUE=DATE:20270113"), ev(`DTSTART;${V}:20270112T090000`, `DTEND;${V}:20270112T100000`, "TRANSP:TRANSPARENT"), ev(`DTSTART;${V}:20270112T090000`, `DTEND;${V}:20270112T100000`, "STATUS:CANCELLED"))), []);
});

test("callers get times and never names, and he gets both", () => {
  const b = busyBlocks(cal(ev("SUMMARY:Doctor\\, Langley", `DTSTART;${V}:20270112T090000`, `DTEND;${V}:20270112T100000`), ev("SUMMARY:Lunch", `DTSTART;${V}:20270112T093000`, `DTEND;${V}:20270112T113000`)), now);
  const theirs = calendarText(b, now, true, false);
  assert.match(theirs, /Tuesday,? January 12: busy 9 a\.m\. to 11:30 a\.m\./);
  assert.match(theirs, /nothing booked/);
  assert.doesNotMatch(theirs, /Doctor|Lunch/);
  assert.match(calendarText(b, now, true, true), /Doctor, Langley, 9 a\.m\./);
  assert.equal(calendarText([], now, false, false), ""); // only a school timetable, and no classes: she says nothing
  assert.doesNotMatch(calendarText(b, now, false, false), /: nothing booked/);
});

test("he texts the link once, and only a real calendar link is kept", async (t) => {
  const kv = new Map(), env = { CONVOS: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => void kv.set(k, v), delete: async (k) => void kv.delete(k) } }, real = globalThis.fetch;
  t.after(() => (globalThis.fetch = real));
  globalThis.fetch = async () => new Response(cal(ev("SUMMARY:Secret", "DTSTART:20200101T090000Z", "DTEND:20200101T100000Z", "RRULE:FREQ=DAILY")));
  assert.equal(await calendarCommand(env, "what's on my calendar"), null);
  for (const bad of ["https://evil.example/a.ics", "https://icloud.com.evil.example/a"]) assert.match(await calendarCommand(env, "calendar " + bad), /only read/);
  assert.equal(kv.size, 0);
  assert.match(await calendarCommand(env, "Calendar webcal://p01-caldav.icloud.com/published/2/abc"), /10 things/);
  assert.match(await calendarFor(env), /busy/);
  assert.doesNotMatch(await calendarFor(env), /Secret/);
  await calendarCommand(env, "calendar off");
  assert.equal(kv.size, 0);
});
