// Things Millie can do on Joshua's own brief calls besides the case: general questions (Samantha, from Turing),
// the weather (Open-Meteo, no key) and "remember this" (KV, read back on later calls).

type KV = { get(k: string): Promise<string | null>; put(k: string, v: string): Promise<void> };

const DONT_KNOW = /couldn't find anything|not going to make something up/i;

// Samantha first; if she has nothing, the fallback (Millie's own model) answers.
export async function askSamantha(q: string, fallback: (q: string) => Promise<string>): Promise<string> {
  try {
    const r = await fetch("https://turing.jaybulb.com/api/ask", {
      method: "POST",
      headers: { "content-type": "application/json", "User-Agent": "secretary" },
      body: JSON.stringify({ q: q.slice(0, 300) }),
      signal: AbortSignal.timeout(2500),
    });
    const a = r.ok ? ((await r.json()) as { answer?: string }).answer ?? "" : "";
    if (a && !DONT_KNOW.test(a)) return a.slice(0, 400);
  } catch (e) {
    console.log("samantha failed:", String(e));
  }
  return fallback(q);
}

// Vancouver by default. Codes per open-meteo.com/en/docs (WMO weather codes), grouped plainly.
export async function weather(lat = 49.2827, lon = -123.1207, place = "Vancouver"): Promise<string> {
  try {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=America%2FVancouver&forecast_days=1`;
    const d = (await (await fetch(u, { signal: AbortSignal.timeout(5000) })).json()) as any;
    const t = Math.round(d.current.temperature_2m), hi = Math.round(d.daily.temperature_2m_max[0]), lo = Math.round(d.daily.temperature_2m_min[0]);
    const rain = d.daily.precipitation_probability_max[0];
    return `In ${place} it's ${t} degrees and ${sky(d.current.weather_code)}, high ${hi}, low ${lo}, ${rain}% chance of rain.`;
  } catch (e) {
    console.log("weather failed:", String(e));
    return "I couldn't get the weather right now.";
  }
}

// Events in the next 16 hours near Vancouver, from Ticketmaster's Discovery API. Needs a free key (TICKETMASTER_API_KEY).
export async function events(key?: string, lat = 49.2827, lon = -123.1207, place = "Vancouver"): Promise<string> {
  if (!key) return "I can't look up events right now.";
  try {
    const from = new Date(), to = new Date(from.getTime() + 16 * 3600_000);
    const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
    const u = `https://app.ticketmaster.com/discovery/v2/events.json?apikey=${encodeURIComponent(key)}&latlong=${lat},${lon}&radius=25&unit=km&startDateTime=${iso(from)}&endDateTime=${iso(to)}&sort=date,asc&size=3`;
    const r = await fetch(u, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`ticketmaster ${r.status}`); // a bad key or a rate limit is not an empty evening
    const d = (await r.json()) as any;
    const list: any[] = d._embedded?.events ?? [];
    if (!list.length) return `I couldn't find any events in ${place} for tonight.`;
    const lines = list.map((e) => {
      const venue = e._embedded?.venues?.[0]?.name, time = String(e.dates?.start?.localTime ?? "").slice(0, 5);
      return `${e.name}${venue ? ` at ${venue}` : ""}${time ? ` (${time})` : ""}`;
    });
    return `Coming up in ${place}: ${lines.join("; ")}.`;
  } catch (e) {
    console.log("events failed:", String(e));
    return "I couldn't get events right now.";
  }
}

export function sky(code: number): string {
  if (code === 0) return "clear";
  if (code <= 3) return "cloudy";
  if (code <= 48) return "foggy";
  if (code <= 67 || (code >= 80 && code <= 82)) return "rainy";
  if (code <= 77 || code === 85 || code === 86) return "snowy";
  return "stormy";
}

export async function remember(kv: KV, item: string): Promise<void> {
  const list = await remembered(kv);
  list.push(`${new Date().toISOString().slice(0, 10)}: ${item.replace(/\s+/g, " ").trim().slice(0, 200)}`);
  await kv.put("remember", JSON.stringify(list.slice(-40)));
}

export async function remembered(kv: KV): Promise<string[]> {
  try {
    return JSON.parse((await kv.get("remember")) ?? "[]");
  } catch {
    return [];
  }
}

import { pullTag } from "./cases.ts";

// Swap Millie's tags for real answers. [REMEMBER: x] saves and disappears; [WEATHER], [EVENTS] and [ASK: q] become spoken answers.
export async function runTags(reply: string, kv: KV, fallback: (q: string) => Promise<string>, ticketsKey?: string): Promise<string> {
  const rem = pullTag(reply, "REMEMBER");
  for (const r of rem.values) await remember(kv, r);
  reply = rem.reply;
  // [WEATHER], or a bare upper case WEATHER when the model drops the brackets.
  if (/\[WEATHER\]|\bWEATHER\b/.test(reply) || /\[weather\]/i.test(reply)) reply = reply.replace(/\[WEATHER\]|\bWEATHER\b/gi, "").trim() + " " + (await weather());
  if (/\[EVENTS\]|\bEVENTS\b/.test(reply)) reply = reply.replace(/\[EVENTS\]|\bEVENTS\b/g, "").trim() + " " + (await events(ticketsKey));
  const ask = pullTag(reply, "ASK");
  reply = ask.reply;
  if (ask.values[0]) reply = `${reply} ${await askSamantha(ask.values[0], fallback)}`;
  return reply.replace(/\s{2,}/g, " ").trim();
}
