import type { Env } from "./index.ts";
import { pullTag } from "./cases.ts";
import { feedStub } from "./live.ts";
import { transcriptSig } from "./transcript.ts";

// Joshua using his Mac by phone. Millie answers [MAC: action | his words], the Secretary app on that Mac does it
// (macos/Secretary/Desk.swift holds the same short list and nothing more) and says how it went.
// It always takes a code read back on this very call, even when the carrier vouches for the number. And because his
// messages from strangers are in her prompt, she may only pass on words he said himself in his last few turns.
const ACTIONS = ["open", "close", "web", "volume", "play", "screen off", "what's open"];

export const deskPass = (env: Pick<Env, "TRIGGER_SECRET">, sid: string) => transcriptSig(env.TRIGGER_SECRET, `desk ${sid}`);

export const DESK_RULES =
  " You can also do a few things on his Mac. When he asks for one, reply only [MAC: action | his words], where action is one of these: " +
  "open (an app, his word for it, like mail, email or browser), close (an app), web (a site he names, or what to search for), " +
  "volume (a number from 0 to 100, up, down, mute or unmute), play (play, pause, next or previous), screen off, what's open. " +
  "Like [MAC: open | email] or [MAC: web | sushi near me] or [MAC: what's open]. Use his own words after the bar and add none. " +
  "One thing at a time. If he wants anything else on the Mac, like typing, clicking or reading his email out, say you can't do that yet.";

export const wantsMac = (reply: string) => /\[\s*MAC\b/i.test(reply) || /\bMAC:/.test(reply);

const squash = (s: string) => s.toLowerCase().replace(/\bdot\b/g, "").replace(/[^\p{L}\p{N}]+/gu, "");
// The one thing she asked the Mac to do, if it's on the list and in his own words.
export function macAsk(reply: string, hisWords: string[]): { action: string; what: string } | null {
  const tag = pullTag(reply.replace(/\[\s*MAC\s*\|/i, "[MAC:"), "MAC").values[0];
  if (!tag) return null;
  const [a, ...rest] = tag.split("|").map((x) => x.trim());
  const action = a.toLowerCase().replace(/[’`]/g, "'").replace(/^whats open$/, "what's open"), what = rest.join(" ").slice(0, 120);
  if (!ACTIONS.includes(action)) return null;
  if (["what's open", "screen off"].includes(action)) return { action, what: "" };
  const heard = squash(hisWords.slice(-4).join(" "));
  const mine = what.split(/[\s.]+/).map(squash).filter((w) => w && !["com", "ca", "org", "the", "a"].includes(w));
  return mine.length && mine.every((w) => heard.includes(w)) ? { action, what } : null;
}

export async function useMac(env: Env, ask: { action: string; what: string }): Promise<string> {
  if (!env.LIVE) return "I can't reach your Mac.";
  try {
    const r = await feedStub(env.LIVE).fetch("https://live/do", { method: "POST", body: JSON.stringify(ask) });
    return (await r.json<{ text: string }>()).text;
  } catch (e) {
    console.log("mac failed:", String(e));
    return "I can't reach your Mac right now.";
  }
}
