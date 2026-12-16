import type { Env } from "./index.ts";
import { sendSms, steer } from "./outbound.ts";
import { newCode, planText, tryGo, type Job } from "./task.ts";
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
  took?: number; // when Joshua last cut in from the app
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
  took?: boolean; // Joshua is cutting in, so a reply still being written is dropped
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
  if (ev.took) c.took = now;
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
  asked = new Map<string, (text: string) => void>(); // things a Mac is doing right now, by id
  env: Env;
  constructor(state: DurableObjectState, env: Env) {
    this.state = state;
    this.env = env;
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
    if (req.method === "GET") return Response.json((await this.state.storage.get<LiveCall>(`call:${new URL(req.url).pathname.slice(1)}`)) ?? null);
    if (new URL(req.url).pathname === "/task") return Response.json({ text: await this.plan((await req.json<{ text: string }>()).text) });
    if (new URL(req.url).pathname === "/go") return Response.json({ text: await this.go((await req.json<{ code: string }>()).code) });
    if (new URL(req.url).pathname === "/do") return Response.json({ text: await this.onMac(await req.json()) });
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

  // Hands one action to the Mac whose owner switched that on, and waits for its word back (src/desk.ts has the rules).
  async onMac(ask: { action: string; what: string }, id: string = crypto.randomUUID()): Promise<string> {
    const job = ask.action === "task" || ask.action === "go";
    const macs = this.state.getWebSockets().filter((ws) => (ws.deserializeAttachment() as { mac?: string } | null)?.mac);
    const mac = macs.filter((ws) => !job || (ws.deserializeAttachment() as { tasks?: boolean }).tasks).at(-1);
    if (!mac) return macs.length ? "Pick a folder for Claude in the Secretary app first." : "Your Mac isn't listening. The Secretary app has to be open on it, with Millie allowed to use it.";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = new Promise<string>((r) => {
      this.asked.set(id, r);
      timer = setTimeout(() => r("Your Mac didn't answer, so I'm not sure that worked."), 7000);
    });
    mac.send(JSON.stringify({ type: "do", id, action: ask.action, text: ask.what }));
    const text = await done;
    clearTimeout(timer);
    this.asked.delete(id);
    return text;
  }

  // A bigger job (src/task.ts): plan it now, do it only when the code from the plan's text comes back.
  async plan(text: string): Promise<string> {
    const old = await this.state.storage.get<Job>("job");
    if (old && old.state !== "waiting" && Date.now() - old.at < 16 * 60_000) return "Claude is still on the last one.";
    const job: Job = { id: crypto.randomUUID(), text, state: "planning", at: Date.now(), misses: 0 };
    await this.state.storage.put("job", job);
    const said = await this.onMac({ action: "task", what: text }, job.id);
    if (!said.startsWith("Claude is looking")) await this.state.storage.delete("job");
    return said;
  }
  async go(code: string): Promise<string> {
    const r = tryGo(await this.state.storage.get<Job>("job"), code, Date.now());
    if (r.keep) await this.state.storage.put("job", r.keep);
    else await this.state.storage.delete("job");
    if (!r.go) return r.say;
    const said = await this.onMac({ action: "go", what: "" }, r.keep!.id);
    if (!said.startsWith("Started")) await this.state.storage.delete("job");
    return said;
  }
  async heardBack(m: { type?: string; id?: string; text?: string }) {
    const job = await this.state.storage.get<Job>("job"), text = String(m.text ?? "").trim();
    if (!job || job.id !== m.id) return;
    if (m.type === "plan" && job.state === "planning") {
      const waiting: Job = { ...job, state: "waiting", at: Date.now(), code: newCode() };
      await this.state.storage.put("job", waiting);
      await sendSms(this.env, this.env.OWNER_PHONE, planText(waiting, text));
    } else if (m.type === "done" && job.state !== "waiting") {
      await this.state.storage.delete("job");
      await sendSms(this.env, this.env.OWNER_PHONE, `"${job.text.slice(0, 60)}": ${text.slice(0, 700)}`);
    }
  }

  // What an app sends: that its Mac may be used (or no longer), or how something went.
  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    try {
      const m = JSON.parse(String(raw)) as { type?: string; mac?: string; tasks?: string; id?: string; text?: string };
      if (m.type === "ready") ws.serializeAttachment({ mac: String(m.mac ?? "").slice(0, 60), tasks: !!m.mac && m.tasks === "yes" });
      if (m.type === "plan" || m.type === "done") await this.heardBack(m);
      if (m.type === "did" && m.id) this.asked.get(m.id)?.(tidy(String(m.text ?? "")).slice(0, 240) || "Done.");
    } catch {
      // not one of ours
    }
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

export const feedStub = (ns: DurableObjectNamespace) => ns.get(ns.idFromName("main"));

// Never throws: a call must go on even if nobody can watch it.
export async function feed(env: Env, ev: LiveEvent): Promise<void> {
  if (!env.LIVE) return;
  try {
    await feedStub(env.LIVE).fetch("https://live/", { method: "POST", body: JSON.stringify(ev) });
  } catch (e) {
    console.log("live feed failed:", String(e));
  }
}

export async function liveCall(env: Env, sid: string): Promise<LiveCall | null> {
  if (!env.LIVE) return null;
  try {
    return await (await feedStub(env.LIVE).fetch(`https://live/${sid}`)).json<LiveCall | null>();
  } catch (e) {
    console.log("live call failed:", String(e));
    return null;
  }
}

// What Joshua types in the app, said on the call right away: Twilio drops whatever it was doing and fetches /voice/say.
export async function sayNow(req: Request, env: Env, origin: string): Promise<Response> {
  const no = (status: number, error: string) => Response.json({ error }, { status });
  if (!(await liveOk(req.headers.get("authorization") ?? "", env))) return no(401, "That key didn't work.");
  const b = await req.json<{ sid?: string; text?: string }>().catch(() => ({}) as { sid?: string; text?: string });
  const text = tidy(String(b.text ?? ""));
  if (!text || text.length > 400) return no(400, "Keep it between 1 and 400 characters.");
  const call = /^CA\w+$/.test(b.sid ?? "") ? await liveCall(env, b.sid!) : null;
  if (!call || call.private || call.state !== "live") return no(409, "That call isn't live.");
  const goal = call.dir === "out" ? await env.CONVOS.get(`goal0:${call.sid}`) : null;
  if (call.dir === "out" && !goal) return no(409, "Millie lost track of this call's goal.");
  await feed(env, { sid: call.sid, took: true });
  const url = `${origin}/voice/say?text=${encodeURIComponent(text)}` + (goal ? `&goal=${encodeURIComponent(goal)}` : "");
  const res = await steer(env, call.sid, { Url: url, Method: "POST" });
  if (res.ok) return Response.json({ ok: true });
  console.log("say failed:", res.status, (await res.text()).slice(0, 200));
  return no(502, "Twilio didn't take it. The call may have just ended.");
}

// The app's key is derived from a trigger key, so it can watch and speak on a live call but never place one.
export async function liveOk(auth: string, env: Pick<Env, "TRIGGER_SECRET" | "MACHINE_TRIGGER">): Promise<boolean> {
  for (const k of [env.TRIGGER_SECRET, env.MACHINE_TRIGGER]) if (k && auth === `Bearer ${await transcriptSig(k, "live")}`) return true;
  return false;
}

export async function openFeed(req: Request, env: Env): Promise<Response> {
  if (!(await liveOk(req.headers.get("authorization") ?? "", env))) return new Response("unauthorized", { status: 401 });
  if (!env.LIVE || req.headers.get("upgrade") !== "websocket") return new Response("expected a websocket", { status: 426 });
  return feedStub(env.LIVE).fetch(req);
}
