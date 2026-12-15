import type { Env } from "./index.ts";
import { recall } from "./memory.ts";
import { remembered } from "./extras.ts";
import { ASK_RULES, LIST_RULES, listText, ownerCallPrompt, type Week } from "./owner.ts";
import { SYSTEM_PROMPT, TEXT_RULES, CALL_RULES, KNOWN_CALLERS, ownerPrompt } from "./prompts.ts";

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

async function portfolio(env: Env) {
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
  const [week, list] = await Promise.all([lastWeek(env), remembered(env.CONVOS)]);
  return ownerCallPrompt(true, week.filter((w) => !w.hush), list); // case calls stay out: the live feed shows this call's words
}

export async function inboundPrompt(env: Env, spoken: boolean, from = "") {
  if (!spoken && from === env.OWNER_PHONE) {
    const [week, quiet, note, list] = await Promise.all([lastWeek(env), env.CONVOS.get("quiet"), env.CONVOS.get("status"), remembered(env.CONVOS)]);
    return ownerPrompt(week, !!quiet, note, ASK_RULES + LIST_RULES + listText(list));
  }
  let base = SYSTEM_PROMPT + (spoken ? CALL_RULES : TEXT_RULES) + (KNOWN_CALLERS[from] ?? "") + (from ? await recall(env.CONVOS, from) : "");
  const status = await env.CONVOS.get("status");
  if (status) base += ` Joshua's own note on his availability: "${status}". Use it when someone asks if he's free or wants to make plans, and still pass the request on.`;
  const list = await portfolio(env);
  if (!list) return base;
  return (
    base +
    " Joshua Trommel is an indie developer in Langley, BC, near Vancouver. His portfolio is jaybulb.com. If someone asks what he " +
    "makes or about one of his apps, answer from this list only and point them to the link. Asked broadly, lead with his " +
    "two main projects, Joshua Tree and Turing, then name two or three apps. Asked for a filter (free, on the App Store, games), check every row and list all that match." +
    (spoken ? " On a call, say links as words, like epiphany dot jaybulb dot com, and never read out long URLs." : "") +
    "\n\nJoshua's projects:\n" + list
  );
}

let claudeKeyDead = false; // set on a 401, so a bad key costs one slow reply, not every reply

// Claude when a key is set and has credit, then Gemini (free tier), then Workers AI (free daily quota, resets 00:00 UTC).
export async function askClaude(env: Env, system: string, history: { role: "user" | "assistant"; content: string }[]) {
  const messages = [{ role: "system", content: system }, ...history];
  if (env.ANTHROPIC_API_KEY && !claudeKeyDead) {
    try {
      return await askAnthropic(env, system, history);
    } catch (e) {
      if (String(e).includes("anthropic 401")) claudeKeyDead = true;
      console.log("claude failed:", String(e));
    }
  }
  // Each Gemini model has its own free rate limit, so a burst that trips one falls through to the next.
  for (const model of env.GEMINI_API_KEY ? ["gemini-3.1-flash-lite", "gemini-2.5-flash-lite"] : []) {
    try {
      const res = await fetch("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${env.GEMINI_API_KEY}` },
        body: JSON.stringify({ model, messages, max_tokens: 300 }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`${model} ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const data: any = await res.json();
      const text = data.choices?.[0]?.message?.content?.trim();
      if (text) return text;
    } catch (e) {
      console.log("gemini failed:", String(e));
    }
  }
  const out: any = await env.AI.run("@cf/meta/llama-3.1-8b-instruct-fast", { messages, max_tokens: 300 });
  return out.response?.trim() || "Sorry, I'm having trouble right now.";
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
