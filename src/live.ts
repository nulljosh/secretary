import type { Env } from "./index.ts";
import { cleanTranscript, transcriptSig } from "./transcript.ts";

// The live feed behind the Mac app: the Worker posts what happens on a call, and every open app hears it at once.
// KV can lag a minute between cities, so this is one Durable Object that holds the last 7 days of calls.
// Case brief calls only ever show that a call happened, never a word of it.
export type LiveLine = { who: "them" | "millie" | "note"; text: string; at: number };
export type LiveCall = {
  sid: string;
  dir: "in" | "out";
  who: string;
  at: number;
  state: "ringing" | "live" | "ended";
  private?: boolean;
  answered?: number;
  ended?: number;
  status?: string; // Twilio's word for how it ended: completed, no-answer, busy, failed, canceled
  summary?: string;
  lines: LiveLine[];
};
export type LiveEvent = {
  sid: string;
  start?: { dir: "in" | "out"; who: string; private?: boolean };
  answered?: boolean;
  asked?: string; // a line Twilio repeated for Millie when nobody answered, shown before what they said
  said?: string; // the other side, once Twilio has the whole sentence
  partial?: string; // the other side, still talking
  reply?: string; // Millie, control tags and all
  note?: string;
  end?: string;
  summary?: string;
};

const tidy = (s: string) => s.replace(/\s+/g, " ").trim(); // Twilio leaves double spaces where it joins phrases
const WEEK = 7 * 86400_000;
const STUCK = 4 * 3600_000; // Twilio's longest call, so one whose end never arrived doesn't stay live

// What Millie's raw reply looks like on screen: her words, plus a note for a key press or a hold.
export function replyLines(reply: string): { who: "millie" | "note"; text: string }[] {
  const press = reply.match(/\[PRESS ([\d*#]+)\]/);
  const spoken = cleanTranscript([{ role: "assistant", content: reply }]).map((l) => ({ who: "millie" as const, text: l.text }));
  if (press) return [{ who: "note", text: `Pressed ${press[1]}` }];
  if (reply.includes("[WAIT]")) return [{ who: "note", text: "On hold" }];
  return spoken;
}

// One event applied to one call. Null means drop it: a call that was never announced stays invisible, so a
// private call can't leak by losing its first event.
export function applyEvent(call: LiveCall | undefined, ev: LiveEvent, now: number): LiveCall | null {
  if (!call && !ev.start) return null;
  const c: LiveCall = call
    ? { ...call, lines: [...call.lines] }
    : { sid: ev.sid, dir: ev.start!.dir, who: ev.start!.who, at: now, state: ev.start!.dir === "in" ? "live" : "ringing", lines: [] };
  if (ev.start?.private) c.private = true;
  if ((ev.answered || ev.start?.dir === "in") && c.state !== "ended") {
    c.state = "live";
    c.answered ??= now;
  }
  if (!c.private) {
    const add = (who: LiveLine["who"], text: string) => {
      const last = c.lines.at(-1);
      if (text && !(who === "note" && last?.who === "note" && last.text === text)) c.lines.push({ who, text, at: now });
    };
    if (ev.asked) add("millie", ev.asked);
    if (ev.said) add("them", tidy(ev.said));
    if (ev.reply) for (const l of replyLines(ev.reply)) add(l.who, l.text);
    if (ev.note) add("note", ev.note);
    if (ev.summary) c.summary = ev.summary;
  }
  if (ev.end) {
    c.state = "ended";
    c.status = ev.end;
    c.ended ??= now;
  }
  return c;
}

// A half heard sentence worth showing. Twilio can send one late, after the whole line is already up.
export function partialFor(call: LiveCall | undefined, text: string): string | null {
  if (!call || call.private || call.state !== "live" || !text.trim()) return null;
  const flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const last = call.lines.filter((l) => l.who === "them").at(-1);
  return last && flat(last.text).startsWith(flat(text)) && call.lines.slice(-2).includes(last) ? null : tidy(text);
}

export class LiveFeed {
  state: DurableObjectState;
  constructor(state: DurableObjectState) {
    this.state = state;
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(req: Request): Promise<Response> {
    if (req.headers.get("upgrade") === "websocket") {
      const { 0: client, 1: server } = new WebSocketPair();
      this.state.acceptWebSocket(server);
      const now = Date.now();
      const calls = [...(await this.state.storage.list<LiveCall>({ prefix: "call:" })).values()]
        .filter((c) => c.at > now - WEEK)
        .map((c) => (c.state !== "ended" && c.at < now - STUCK ? { ...c, state: "ended" as const } : c));
      server.send(JSON.stringify({ type: "calls", calls }));
      return new Response(null, { status: 101, webSocket: client });
    }
    const ev = await req.json<LiveEvent>();
    const key = `call:${ev.sid}`;
    const old = await this.state.storage.get<LiveCall>(key);
    if (ev.partial !== undefined) {
      const text = partialFor(old, ev.partial);
      if (text) this.send({ type: "partial", sid: ev.sid, text });
      return new Response("ok");
    }
    const call = applyEvent(old, ev, Date.now());
    if (!call) return new Response("ok");
    await this.state.storage.put(key, call);
    if (!old && (await this.state.storage.getAlarm()) === null) await this.state.storage.setAlarm(call.at + WEEK);
    this.send({ type: "call", call });
    return new Response("ok");
  }

  // Calls leave after 7 days, the same as transcripts everywhere else.
  async alarm() {
    const calls = [...(await this.state.storage.list<LiveCall>({ prefix: "call:" })).values()];
    const cut = Date.now() - WEEK;
    const left = calls.filter((c) => c.at > cut);
    for (const c of calls) if (c.at <= cut) await this.state.storage.delete(`call:${c.sid}`);
    if (left.length) await this.state.storage.setAlarm(Math.min(...left.map((c) => c.at)) + WEEK);
  }

  webSocketClose(ws: WebSocket) {
    ws.close();
  }

  send(message: unknown) {
    const text = JSON.stringify(message);
    for (const ws of this.state.getWebSockets()) {
      try {
        ws.send(text);
      } catch {
        // a window that just closed
      }
    }
  }
}

const feedStub = (ns: DurableObjectNamespace) => ns.get(ns.idFromName("main"));

// Never throws: a call must go on even if nobody can watch it.
export async function feed(env: Env, ev: LiveEvent): Promise<void> {
  if (!env.LIVE) return;
  try {
    await feedStub(env.LIVE).fetch("https://live/", { method: "POST", body: JSON.stringify(ev) });
  } catch (e) {
    console.log("live feed failed:", String(e));
  }
}

// The app's key is derived from a trigger key, so it can watch calls but never place one.
export async function liveOk(auth: string, env: Pick<Env, "TRIGGER_SECRET" | "MACHINE_TRIGGER">): Promise<boolean> {
  for (const k of [env.TRIGGER_SECRET, env.MACHINE_TRIGGER]) if (k && auth === `Bearer ${await transcriptSig(k, "live")}`) return true;
  return false;
}

export async function openFeed(req: Request, env: Env): Promise<Response> {
  if (!(await liveOk(req.headers.get("authorization") ?? "", env))) return new Response("unauthorized", { status: 401 });
  if (!env.LIVE || req.headers.get("upgrade") !== "websocket") return new Response("expected a websocket", { status: 426 });
  return feedStub(env.LIVE).fetch(req);
}
