import type { Env } from "./index.ts";
import { calendarFor } from "./calendar.ts";
import { recall } from "./memory.ts";
import { remembered } from "./extras.ts";
import { ASK_RULES, LIST_RULES, listText, ownerCallPrompt, type Week } from "./owner.ts";
import { whoIs } from "./screen.ts";
import { SYSTEM_PROMPT, TEXT_RULES, CALL_RULES, FAMILY, ownerPrompt } from "./prompts.ts";

// Joshua's public project list, read live from jaybulb.com and cached a day, so texters can ask what he makes.
// One line per project from the #apps list on jaybulb.com: name, what it does, link, price, where to get it.
export function parsePortfolio(html: string) {
  const rows = [...html.matchAll(/<div class="who"><a href="([^"]+)">([^<]+)<\/a><span>([^<]+)<\/span><\/div>(?:<span class="price">([^<]+)<\/span>)?(?:<a class="button" href="([^"]+)">([^<]+)<\/a>)?/g)];
  return rows
    .map(([, site, name, about, price, link, label]) => {
      const where =
        label === "App Store" ? `on the App Store ${link}` :
        label === "GitHub" ? `not on the App Store, code on GitHub ${link}` :
        "web only, not on the App Store";
      return `- ${name}: ${about.replace(/&amp;/g, "&")}. ${site}. ${price ? `${price}, ` : ""}${where}`; // the site dropped prices in December
    })
    .join("\n");
}

// Half the length for calls: a shorter prompt answers sooner, and nobody can click a link on the phone.
export const spokenList = (list: string) =>
  list.replace(/https:\/\/([\w.-]+)\. /g, "$1. ").replace(/,? ?(not on the App Store, code on GitHub|on the App Store) \S+/g, (_, w) => (w[0] === "o" ? " App Store." : " GitHub.")).replace(/web only, not on the App Store/g, "Web.");

export async function portfolio(env: Env) {
  const cached = await env.CONVOS.get("portfolio");
  if (cached) return cached;
  try {
    const text = parsePortfolio(await (await fetch("https://jaybulb.com/")).text());
    if (text) await env.CONVOS.put("portfolio", text, { expirationTtl: 86400 });
    else console.log("portfolio is empty: did the list on jaybulb.com change shape?");
    return text;
  } catch (e) {
    console.log("portfolio fetch failed:", String(e));
    return "";
  }
}

const lastWeek = async (env: Env) => (await env.CONVOS.list<Week>({ prefix: "t:" })).keys.flatMap((k) => (k.metadata ? [k.metadata] : []));

// Joshua on the phone. open: the call is proven to be him, so his list and messages go in.
export async function ownerCall(env: Env, open: boolean): Promise<string> {
  if (!open) return ownerCallPrompt(false);
  const [week, list, cal] = await Promise.all([lastWeek(env), remembered(env.CONVOS), calendarFor(env, true)]);
  return ownerCallPrompt(true, week.filter((w) => !w.hush), list) + cal; // case calls stay out: the live feed shows this call's words
}

export async function inboundPrompt(env: Env, spoken: boolean, from = "") {
  if (!spoken && from === env.OWNER_PHONE) {
    const [week, quiet, note, list, cal] = await Promise.all([lastWeek(env), env.CONVOS.get("quiet"), env.CONVOS.get("status"), remembered(env.CONVOS), calendarFor(env, true)]);
    return ownerPrompt(week, !!quiet, note, ASK_RULES + LIST_RULES + listText(list) + cal);
  }
  let base = SYSTEM_PROMPT + (spoken ? CALL_RULES : TEXT_RULES) + (FAMILY[whoIs(env, from) ?? ""] ?? "") + (from ? await recall(env.CONVOS, from) : "");
  const status = await env.CONVOS.get("status");
  if (status) base += ` Joshua's own note on his availability: "${status}". Use it when someone asks if he's free or wants to make plans, and still pass the request on.`;
  base += (await calendarFor(env)) + "\n\n";
  const list = await portfolio(env);
  if (!list) return base;
  return (
    base +
    " Joshua Trommel is an indie developer in Langley, BC, near Vancouver. His portfolio is jaybulb.com. If someone asks what he " +
    "makes or about one of his apps, answer from this list only and point them to the link. " +
    (spoken ? "If they name one project, say only what that one is and stop. If they ask what he makes in general, say just the names of Joshua Tree, Turing and two or three apps in one short sentence, and ask which one they'd like to hear about." : "Asked broadly, lead with his two main projects, Joshua Tree and Turing, then name two or three apps.") +
    " Asked for a filter (free, on the App Store, games), check every row and list all that match. Say what an app does in the words of its row and never guess more; a game is a row that says game, trivia, RPG or platformer." +
    (spoken ? " On a call, say links as words, like epiphany dot jaybulb dot com, and never read out long URLs." : "") +
    "\n\nJoshua's projects:\n" + (spoken ? spokenList(list) : list)
  );
}

// How long each step of a reply took, one log line each: npx wrangler tail --search "ms "
export async function timed<T>(what: string, job: Promise<T>): Promise<T> {
  const t = Date.now();
  try {
    return await job;
  } finally {
    console.log(`ms ${what} ${Date.now() - t}`);
  }
}

let claudeKeyDead = false; // set on a 401, so a bad key costs one slow reply, not every reply

// Claude when a key is set and has credit, then Gemini (free tier), then Workers AI (free daily quota, resets 00:00 UTC).
// On a call Samantha's model goes first and a smaller one races it when it's slow, both on our own Cloudflare account.
export async function askClaude(env: Env, system: string, history: { role: "user" | "assistant"; content: string }[], call = false) {
  const messages = [{ role: "system", content: system }, ...history];
  if (!call && env.ANTHROPIC_API_KEY && !claudeKeyDead) {
    try {
      return await timed("claude", askAnthropic(env, system, history));
    } catch (e) {
      if (String(e).includes("anthropic 401")) claudeKeyDead = true;
      console.log("claude failed:", String(e));
    }
  }
  // Any model can stall for seconds now and then, so if one keeps us waiting the next is asked too and the first answer wins.
  // Each Gemini model has its own free rate limit, so a burst that trips one also falls to the other.
  const tries = (env.GEMINI_API_KEY ? ["gemini-2.5-flash-lite", "gemini-3.1-flash-lite"] : []).map((model) => () => askGemini(env, model, messages));
  if (call) tries.unshift(() => askCloudflare(env, SAMANTHA, messages), () => askCloudflare(env, BACKUP, messages));
  const text = await firstAnswer(tries, call ? 800 : 1200);
  if (text) return text;
  const out: any = await timed("workers-ai", env.AI.run("@cf/meta/llama-3.1-8b-instruct-fast", { messages, max_tokens: 300 }));
  return out.response?.trim() || "Sorry, I'm having trouble right now.";
}

// Starts the first try, and the next one once that fails or has kept us waiting. First real answer wins; "" if none do.
export function firstAnswer(tries: (() => Promise<string>)[], wait: number): Promise<string> {
  return new Promise((resolve) => {
    let next = 0, running = 0, done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (text: string) => {
      done = true;
      clearTimeout(timer);
      resolve(text);
    };
    const start = () => {
      clearTimeout(timer);
      if (next >= tries.length) return running ? undefined : finish("");
      running++;
      const job = tries[next++]();
      if (next < tries.length) timer = setTimeout(start, wait);
      job.catch((e) => (console.log("model failed:", String(e)), "")).then((text) => {
        running--;
        if (!done) text ? finish(text) : start();
      });
    };
    start();
  });
}

// What Samantha runs on at turing.jaybulb.com. Her own weights only pick tools on the Mac; when they can hold a
// conversation, this is the line to change.
const SAMANTHA = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const BACKUP = "@cf/mistralai/mistral-small-3.1-24b-instruct";
async function askCloudflare(env: Env, model: string, messages: { role: string; content: string }[]): Promise<string> {
  const late = new Promise<never>((_, no) => setTimeout(() => no(new Error(`${model} took over 6 s`)), 6000));
  const out: any = await timed(model === SAMANTHA ? "samantha" : "mistral", Promise.race([env.AI.run(model as any, { messages, max_tokens: 300 } as any), late]));
  return String(out?.response ?? "").trim();
}

// For a question Samantha's site couldn't answer.
export const quickAnswer = (env: Env) => (q: string) =>
  askClaude(env, "Answer Joshua's question in one or two short spoken sentences, plain text, no lists.", [{ role: "user", content: q }], true).catch(() => "I don't know that one.");

async function askGemini(env: Env, model: string, messages: { role: string; content: string }[]): Promise<string> {
  const res = await timed(model, fetch("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.GEMINI_API_KEY}` },
    body: JSON.stringify({ model, messages, max_tokens: 300 }),
    signal: AbortSignal.timeout(6000),
  }));
  if (!res.ok) throw new Error(`${model} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data: any = await res.json();
  return data.choices?.[0]?.message?.content?.trim() ?? "";
}

async function askAnthropic(env: Env, system: string, history: { role: "user" | "assistant"; content: string }[]) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-sonnet-5-5",
      max_tokens: 300,
      system,
      messages: history,
    }),
  });
  if (!res.ok) throw new Error(`anthropic ${res.status}: ${await res.text()}`);
  const data: any = await res.json();
  return data.content?.[0]?.text?.trim() ?? "Sorry, I'm having trouble right now.";
}
