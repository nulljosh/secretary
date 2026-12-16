import type { Env } from "./index.ts";

// Joshua's calendar, read from a private link he texts once ("calendar <link>", from iCloud or Google). Callers only ever
// hear whether he's busy at the time they ask about: event names go into the prompt only when it's him.
// KV: cal:link (his link), cal:ics (the last copy), cal:classes (his school timetable, used until there's a link).
const TZ = "America/Vancouver", DAY = 86400_000, FRESH = 15 * 60_000, DAYS = 10;
type Wall = { day: number; min: number; utc: number; allDay: boolean }; // day: days since 1970 on the wall calendar, in Vancouver
type Ev = { uid: string; title: string; start: Wall; end: Wall; rule: Record<string, string>; skip: Set<number> };
export type Block = { day: number; from: number; to: number; title: string };

const wall = (utc: number, tz = TZ): number => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(utc).map((x) => [x.type, +x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
};
function when(value: string, tz = TZ): Wall {
  const m = value.match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)\d*(Z)?)?/);
  if (!m) return { day: NaN, min: 0, utc: NaN, allDay: false };
  const asIf = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0));
  if (!m[4]) return { day: asIf / DAY, min: 0, utc: asIf, allDay: true };
  let utc = asIf;
  if (!m[6]) for (let i = 0; i < 2; i++) utc += asIf - wall(utc, tz); // twice, for the hour either side of a clock change
  const here = wall(utc);
  return { day: Math.floor(here / DAY), min: (here % DAY) / 60_000, utc, allDay: false };
}

export function parseIcs(text: string): Ev[] {
  const out: Ev[] = [];
  for (const body of text.replace(/\r?\n[ \t]/g, "").split("BEGIN:VEVENT").slice(1)) {
    const lines = body.split("END:VEVENT")[0].replace(/BEGIN:VALARM[\s\S]*?END:VALARM/g, "").split(/\r?\n/);
    const get = (name: string) => lines.filter((l) => l.startsWith(name + ":") || l.startsWith(name + ";")).map((l) => {
      const at = l.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/), tz = l.slice(0, at).match(/TZID="?([^;":]+)/)?.[1];
      let ok = tz;
      try { if (tz) new Intl.DateTimeFormat("en-US", { timeZone: tz }); } catch { ok = undefined; } // Outlook's own zone names
      return { value: l.slice(at + 1), tz: ok };
    });
    const one = (name: string) => get(name)[0]?.value ?? "", date = (name: string) => get(name).flatMap((x) => x.value.split(",").map((v) => when(v, x.tz)));
    if (one("STATUS") === "CANCELLED" && !one("RECURRENCE-ID")) continue;
    const start = date("DTSTART")[0];
    if (!start || isNaN(start.utc)) continue;
    const end = date("DTEND")[0] ?? { ...start, min: start.min + (Number(one("DURATION").match(/(\d+)H/)?.[1] ?? 0) * 60 + Number(one("DURATION").match(/(\d+)M/)?.[1] ?? 0)) };
    const moved = date("RECURRENCE-ID")[0];
    if (moved) out.push({ uid: one("UID"), title: "", start: moved, end: moved, rule: { MOVED: "1" }, skip: new Set() });
    // All day events (birthdays, holidays) and ones marked free don't make him busy.
    if (start.allDay || one("TRANSP") === "TRANSPARENT" || one("STATUS") === "CANCELLED") continue;
    out.push({
      uid: one("UID"), title: one("SUMMARY").replace(/\\n/gi, " ").replace(/\\(.)/g, "$1").slice(0, 60), start, end,
      rule: moved ? {} : Object.fromEntries(one("RRULE").split(";").filter(Boolean).map((x) => x.split("=") as [string, string])),
      skip: new Set(date("EXDATE").map((d) => d.day)),
    });
  }
  // One date of a series that was moved or cancelled: the series skips it, and its own entry stands.
  for (const m of out.filter((e) => e.rule.MOVED)) for (const e of out) if (e.uid === m.uid && e.rule.FREQ) e.skip.add(m.start.day);
  return out.filter((e) => !e.rule.MOVED);
}

const NAMES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const weekday = (day: number) => (((day + 4) % 7) + 7) % 7; // day 0 was a Thursday
const date = (day: number) => new Date(day * DAY);
function lands({ start, rule }: Ev, day: number): boolean {
  if (day < start.day) return false;
  if (!rule.FREQ) return day === start.day;
  const every = Number(rule.INTERVAL ?? 1), by = rule.BYDAY?.split(","), a = date(start.day), b = date(day);
  if (rule.UNTIL && day > when(rule.UNTIL).day) return false;
  const months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth();
  const inMonth = () => {
    if (!by) return rule.BYMONTHDAY ? rule.BYMONTHDAY.split(",").includes(String(b.getUTCDate())) : a.getUTCDate() === b.getUTCDate();
    const nth = Math.ceil(b.getUTCDate() / 7), last = date(day + 7).getUTCMonth() !== b.getUTCMonth(), name = NAMES[weekday(day)];
    const spots = by.concat(rule.BYSETPOS && by.length === 1 ? [rule.BYSETPOS + by[0]] : []).filter((x) => /\d/.test(x));
    return spots.some((x) => x.endsWith(name) && (parseInt(x) === nth || (parseInt(x) === -1 && last)));
  };
  switch (rule.FREQ) {
    case "DAILY": return (day - start.day) % every === 0 && (!by || by.includes(NAMES[weekday(day)]));
    case "WEEKLY": {
      const monday = (d: number) => d - ((weekday(d) + 6) % 7);
      return ((monday(day) - monday(start.day)) / 7) % every === 0 && (by ? by.includes(NAMES[weekday(day)]) : weekday(day) === weekday(start.day));
    }
    case "MONTHLY": return months % every === 0 && inMonth();
    case "YEARLY": return months % (12 * every) === 0 && inMonth();
  }
  return false;
}
function happens(e: Ev, day: number): boolean {
  if (e.skip.has(day) || !lands(e, day)) return false;
  if (!e.rule.COUNT) return true;
  let n = 0;
  for (let d = e.start.day; d <= day; d++) if (lands(e, d)) n++;
  return n <= Number(e.rule.COUNT);
}

export function busyBlocks(ics: string, now: number, days = DAYS): Block[] {
  const today = Math.floor(wall(now) / DAY), out: Block[] = [];
  for (const e of parseIcs(ics)) {
    const long = (e.end.day - e.start.day) * 1440 + e.end.min - e.start.min;
    if (long <= 0) continue;
    const back = Math.min(60, Math.ceil(long / 1440)); // it may have begun before today
    for (let d = today - back; d < today + days; d++)
      if (happens(e, d))
        for (let x = 0; x * 1440 < e.start.min + long; x++) {
          const from = x ? 0 : e.start.min, to = Math.min(1440, e.start.min + long - x * 1440);
          if (d + x >= today && d + x < today + days && to > from) out.push({ day: d + x, from, to, title: e.title });
        }
  }
  return out.sort((a, b) => a.day - b.day || a.from - b.from);
}

const clock = (min: number) => (min >= 1440 ? "midnight" : `${Math.floor(min / 60) % 12 || 12}${min % 60 ? ":" + String(min % 60).padStart(2, "0") : ""} ${min < 720 ? "a.m." : "p.m."}`);
const dayName = (day: number) => date(day).toLocaleDateString("en-CA", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });

// mine: it's Joshua asking, so he hears what each thing is. Otherwise only times, joined up, go anywhere near the prompt.
export function calendarText(blocks: Block[], now: number, whole: boolean, mine: boolean): string {
  if (!whole && !blocks.length) return "";
  const here = wall(now), today = Math.floor(here / DAY), lines: string[] = [];
  for (let d = today; d < today + DAYS; d++) {
    const on = blocks.filter((b) => b.day === d), joined: Block[] = [];
    for (const b of on) {
      const last = joined.at(-1);
      if (!mine && last && b.from <= last.to) last.to = Math.max(last.to, b.to);
      else joined.push({ ...b });
    }
    if (joined.length || whole) lines.push(`- ${dayName(d)}: ${joined.map((b) => `${mine ? (b.title || "busy") + ", " : "busy "}${clock(b.from)} to ${clock(b.to)}`).join("; ") || "nothing booked"}`);
  }
  const head = `\n\nIt is now ${dayName(today)}, ${clock((here % DAY) / 60_000)} in Vancouver. Joshua's calendar:\n${lines.join("\n")}\n`;
  if (mine) return head;
  return head +
    (whole
      ? "If someone asks whether he's free at a certain time, say only whether he's busy then or has nothing booked then, and that you'll pass it on so he can confirm. Never promise he'll be there. "
      : "These are only some of his busy times. If someone asks about one of them, say only that he's busy then. For any other time say you don't know if he's free, and you'll pass it on. Never say he's free or has nothing booked. ") +
    "If they ask when he's free in general, ask what day and time suits them. Never read this list out, and never say or guess what he is doing. " +
    (whole ? "For a day that isn't listed, say you can't see that far." : "");
}

const asLink = (raw: string) => {
  try {
    const u = new URL(raw.trim().replace(/^webcal:/i, "https:"));
    return u.protocol === "https:" && /(^|\.)(icloud\.com|calendar\.google\.com|outlook\.(com|live\.com|office365\.com|office\.com))$/.test(u.hostname) ? u.href : null;
  } catch {
    return null;
  }
};
async function copy(link: string): Promise<string | null> {
  try {
    const r = await fetch(link, { signal: AbortSignal.timeout(6000) }), text = r.ok ? await r.text() : "";
    return text.includes("BEGIN:VCALENDAR") ? text : null;
  } catch {
    return null; // the link is private, so it never goes in a log
  }
}

// Fetches a new copy when the last one is over 15 minutes old. Runs while she says hello, so nobody waits on it.
export async function refreshCalendar(env: Env): Promise<void> {
  const link = await env.CONVOS.get("cal:link");
  if (!link || Date.now() - Number((await env.CONVOS.get("cal:at")) ?? 0) < FRESH) return;
  const ics = await copy(link);
  if (!ics) return console.log("calendar didn't load, using the last copy");
  await Promise.all([env.CONVOS.put("cal:ics", ics, { expirationTtl: 86400 * 2 }), env.CONVOS.put("cal:at", String(Date.now()))]);
}

export async function calendarFor(env: Env, mine = false): Promise<string> {
  const ics = await env.CONVOS.get("cal:ics"), text = ics ?? (await env.CONVOS.get("cal:classes"));
  if (!text) return "";
  try {
    return calendarText(busyBlocks(text, Date.now()), Date.now(), !!ics, mine);
  } catch (e) {
    console.log("calendar unreadable:", String(e));
    return "";
  }
}

// Joshua texts "calendar <link>" once, or "calendar off". Null means the text wasn't about this.
export async function calendarCommand(env: Env, body: string): Promise<string | null> {
  const m = body.trim().match(/^calendar\s+(off|(?:https|webcal):\S+)$/i);
  if (!m) return null;
  if (/^off$/i.test(m[1])) {
    await Promise.all(["cal:link", "cal:ics", "cal:at"].map((k) => env.CONVOS.delete(k)));
    return "Calendar off. I've forgotten the link.";
  }
  const link = asLink(m[1]);
  if (!link) return "I can only read iCloud, Google or Outlook calendar links.";
  const ics = await copy(link);
  if (!ics) return "That link didn't open as a calendar. Check it's the subscribe link (ends in .ics, or starts with webcal).";
  await Promise.all([env.CONVOS.put("cal:link", link), env.CONVOS.put("cal:ics", ics, { expirationTtl: 86400 * 2 }), env.CONVOS.put("cal:at", String(Date.now()))]);
  return `Got it, ${busyBlocks(ics, Date.now()).length} things in the next ${DAYS} days. Callers only hear busy or nothing booked. Text "calendar off" to stop.`;
}
