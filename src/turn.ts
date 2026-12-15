import type { Env } from "./index.ts";
import { askClaude, inboundPrompt, ownerCall, quickAnswer, timed } from "./ai.ts";
import type { LiveBrief } from "./cases.ts";
import { remembered } from "./extras.ts";
import { orderLines, STILL_THERE } from "./lines.ts";
import { runOwnerTags, savesSomething, wantsUnlock } from "./owner.ts";
import { outboundSystemPrompt, ownerBriefPrompt } from "./prompts.ts";
import { takeCallback } from "./screen.ts";
import { speak, spokenCap } from "./voice.ts";

// One turn of a phone call, from what they said to what Millie says back.
// Twilio waits through about 2 seconds of silence before it hands over the words, and the last half heard words it sends
// are nearly always the final ones. So she starts answering on those, and the answer is usually ready when Twilio asks.
// Each call has its own Durable Object: it holds the history (KV can be a minute stale when Twilio changes city) and the head start.
export type Msg = { role: "user" | "assistant"; content: string };
export type Turn = { origin: string; sid: string; from: string; to: string; goal: string | null; boss: boolean; open: boolean; again: string | null; said: string };
export type Thought = {
  history: Msg[]; // ends with what they said
  asked?: string; // the repeated line they were answering, if any
  brief: LiveBrief | null;
  toOwner: boolean;
  reply: string; // "" when every model failed
  voiced?: { text: string; xml: string };
};

const PAUSE = 500; // ms without a new word before she starts on an answer
// Models drop the brackets now and then, and a bare WAIT would be read out loud.
export const bracket = (reply: string) => reply.replace(/(?<![\[\w])(WAIT|TRANSFER|UNLOCK|WEATHER|PRESS [\d*#]+)(?![\w\]])/g, "[$1]");

const flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// Works out a reply without changing anything: saving, ticking off and texting are left to the Worker, because a head
// start is thrown away when they keep talking. stillWanted is checked before the voice, which costs credits.
export async function think(env: Env, t: Turn, before: Msg[], stillWanted = () => true): Promise<Thought> {
  const swapped = t.goal && (await env.CONVOS.get(`goal:${t.sid}`)); // a goal stored there replaces the goal mid-call
  const goal = swapped || t.goal;
  const [briefRaw, lang] = await Promise.all([goal ? env.CONVOS.get(`brief:${t.sid}`) : null, goal ? null : env.CONVOS.get(`lang:${t.sid}`)]);
  const brief: LiveBrief | null = briefRaw ? JSON.parse(briefRaw) : null;
  const toOwner = !!brief && t.to === env.OWNER_PHONE;
  const asked = t.again && goal ? (t.again === "order" && orderLines(goal)[1]) || STILL_THERE : undefined;
  const history: Msg[] = [...before, ...(asked ? [{ role: "assistant" as const, content: asked }] : []), { role: "user", content: t.said }];
  const base = { history, asked, brief, toOwner };
  try {
    const system = goal
      ? toOwner ? ownerBriefPrompt(goal, brief!.text, await remembered(env.CONVOS)) : outboundSystemPrompt(goal, brief?.text)
      : t.boss ? await ownerCall(env, t.open)
      : (await inboundPrompt(env, true, t.from)) + (lang === "fr" ? " The caller chose French: reply only in French." : "");
    let reply = bracket(await askClaude(env, system, history, true));
    if (t.boss && !t.open && wantsUnlock(reply)) reply = "[UNLOCK]";
    else if (t.boss && !savesSomething(reply)) reply = await runOwnerTags(reply, env.CONVOS, quickAnswer(env)); // weather and Samantha only look things up
    const text = goal ? spokenCap(reply) : takeCallback(reply).reply;
    if (brief || !text || text.includes("[") || (t.boss && savesSomething(reply)) || !stillWanted()) return { ...base, reply };
    return { ...base, reply, voiced: { text, xml: await speak(env, t.origin, text, true) } };
  } catch (e) {
    console.log("voice reply failed:", String(e));
    return { ...base, reply: "" };
  }
}

export class CallTurn {
  state: DurableObjectState;
  env: Env;
  guess?: { key: string; thought: Promise<Thought> };
  heard = 0; // goes up with every new word, so an older pause knows it's stale
  answered = { said: "", raw: "", at: 0 };
  constructor(state: DurableObjectState, env: Env) {
    this.state = state;
    this.env = env;
  }

  async fetch(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname;
    if (path === "/history") {
      if (req.method === "GET") return Response.json(await this.history());
      this.guess = undefined; // whatever she was working on was for the conversation before this
      await this.state.storage.put("history", await req.json());
      await this.state.storage.setAlarm(Date.now() + 3600_000);
      return new Response("ok");
    }
    const { wait, ...t } = await req.json<Turn & { wait: number }>();
    const key = JSON.stringify([flat(t.said), t.goal, t.open, t.again]);
    if (path === "/heard") {
      const late = Date.now() - this.answered.at < 3000 && this.answered.said.startsWith(flat(t.said));
      if (late || this.guess?.key === key) return new Response("ok");
      const n = ++this.heard;
      await new Promise((r) => setTimeout(r, PAUSE));
      if (n !== this.heard) return new Response("ok");
      const thought = this.history().then((h) => think(this.env, t, h, () => n === this.heard));
      this.guess = { key, thought };
      await thought;
      return new Response("ok");
    }
    // /answer, or /more after she said "one moment"
    if (path === "/more" && !this.guess) return Response.json({ lost: true });
    const ready = path === "/more" || this.guess?.key === key;
    if (!ready) {
      this.heard++;
      this.guess = { key, thought: this.history().then((h) => think(this.env, t, h)) };
    }
    if (path === "/answer") {
      console.log(ready ? "head start used" : "no head start");
      this.answered = { said: flat(t.said), raw: t.said, at: Date.now() };
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const slow = new Promise<{ slow: true }>((r) => (timer = setTimeout(() => r({ slow: true }), wait)));
    const out = await Promise.race([this.guess!.thought, slow]);
    clearTimeout(timer);
    if ("history" in out) out.history.at(-1)!.content = this.answered.raw; // Twilio's final text has the capitals and full stops
    return Response.json(out);
  }

  async history(): Promise<Msg[]> {
    return (await this.state.storage.get<Msg[]>("history")) ?? [];
  }

  // An hour after the last word. The copy Joshua reads is kept apart, for 7 days.
  async alarm() {
    await this.state.storage.deleteAll();
  }
}

const stub = (env: Env, sid: string) => env.CALL!.get(env.CALL!.idFromName(sid));
export const isCall = (env: Env, key: string) => !!env.CALL && key.startsWith("CA");
export const callHistory = async (env: Env, sid: string): Promise<Msg[]> => (await stub(env, sid).fetch("https://call/history")).json();
export const keepCallHistory = async (env: Env, sid: string, history: unknown): Promise<void> => void (await stub(env, sid).fetch("https://call/history", { method: "POST", body: JSON.stringify(history) }));

// Half heard words: she may start on an answer.
export async function headStart(env: Env, t: Turn): Promise<void> {
  if (!env.CALL || !flat(t.said)) return;
  try {
    await stub(env, t.sid).fetch("https://call/heard", { method: "POST", body: JSON.stringify(t) });
  } catch (e) {
    console.log("head start failed:", String(e));
  }
}

// The answer. slow: not ready within wait ms, so say "one moment" and ask again with more. lost: nothing to ask again for.
export async function answer(env: Env, t: Turn, wait: number, more = false): Promise<Thought | { slow: true } | { lost: true }> {
  if (!env.CALL) return think(env, t, JSON.parse((await env.CONVOS.get(t.sid)) ?? "[]"));
  return timed("answer", stub(env, t.sid).fetch(`https://call/${more ? "more" : "answer"}`, { method: "POST", body: JSON.stringify({ ...t, wait }) }).then((r) => r.json<Thought>()));
}
