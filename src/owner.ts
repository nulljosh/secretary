import type { Env } from "./index.ts";
import { matchItem, takeDone } from "./cases.ts";
import { DESK_RULES, wantsMac } from "./desk.ts";
import { TASK_RULES, wantsTask } from "./task.ts";
import { remembered, runTags } from "./extras.ts";
import { transcriptSig } from "./transcript.ts";

// Joshua calling or texting his own line: Samantha's answers, the weather, his week and his list.
// A caller ID can be faked, so a call from his number only gets the private half (list, messages) once it's proven:
// the carrier vouches for the number, or he reads back a code texted to his phone. A text needs neither, because the
// answer goes to his real phone whoever sent it. Nothing is stored: the proof rides in the action URL, which Twilio signs.

// Twilio's word that the caller's own carrier knows them and that the number is theirs.
export const attested = (params: Record<string, string>) => (params.StirVerstat ?? "").startsWith("TN-Validation-Passed-A");

export const passFor = (env: Pick<Env, "TRIGGER_SECRET">, sid: string) => transcriptSig(env.TRIGGER_SECRET, `owner ${sid}`);
export async function codeFor(env: Pick<Env, "TRIGGER_SECRET">, sid: string): Promise<string> {
  return String(parseInt((await transcriptSig(env.TRIGGER_SECRET, `code ${sid}`)).slice(0, 12), 16) % 1_000_000).padStart(6, "0");
}
export const TRIES = 3;

const WORDS: Record<string, string> = { zero: "0", oh: "0", o: "0", one: "1", two: "2", to: "2", too: "2", three: "3", four: "4", for: "4", five: "5", six: "6", seven: "7", eight: "8", ate: "8", nine: "9" };
// "It's 12 34, five six" -> "123456"
export function spokenDigits(said: string): string {
  return said.toLowerCase().split(/[^a-z0-9]+/).map((w) => WORDS[w] ?? (/^\d+$/.test(w) ? w : "")).join("");
}

export type Week = { kind: string; who: string; at: number; line: string; hush?: boolean }; // hush: a case call
const when = (at: number) => new Date(at).toLocaleString("en-CA", { timeZone: "America/Vancouver", weekday: "short", hour: "numeric", minute: "2-digit" });

export const LIST_RULES =
  " To add something to his list, say it's added and put [REMEMBER: the item] at the end. When he says one is done or to take it off, say so and put [DONE: the item as written on the list] at the end.";
export const ASK_RULES =
  " For the weather, reply only [WEATHER]. For what's on around town or what to do tonight, reply only [EVENTS]. For any general question (facts, news, math, how to), reply only [ASK: his question] and Samantha, his own AI, answers it.";
export const listText = (list: string[]) => "\n\nHis list:\n" + (list.map((l) => `- ${l.replace(/^\d{4}-\d\d-\d\d: /, "")}`).join("\n") || "Empty.");

export function ownerCallPrompt(open: boolean, week: Week[] = [], list: string[] = []): string {
  return (
    "You are Millie, Joshua's AI phone assistant, and this is Joshua himself calling, your boss. This is spoken aloud: one or two short sentences, " +
    "plain words, no lists, no dashes. Never introduce yourself, never offer to take a message, and never talk about him in the third person. " +
    "Say goodbye only once he is done, and then just goodbye." +
    ASK_RULES +
    (open
      ? LIST_RULES +
        DESK_RULES +
        TASK_RULES +
        " Answer about his calls, texts and list only from what is below, and never invent one. To place a call for him, tell him to text: call, the number, and the goal." +
        listText(list) +
        "\n\nCalls and texts in the last week:\n" +
        ([...week].sort((a, b) => b.at - a.at).slice(0, 10).map((i) => `- ${when(i.at)}, ${i.kind} ${i.who}: ${i.line}`).join("\n") || "None.")
      : " You don't have his list, his messages or anything private yet. If he asks for any of it, or to add, change or do something, like opening an app on his computer, reply only [UNLOCK].")
  );
}

// Anything private while the call is still locked asks for the code instead of running.
export const savesSomething = (reply: string) => /\[\s*(?:REMEMBER|DONE)\b/i.test(reply) || /\b(?:REMEMBER|DONE):/.test(reply); // models drop the brackets now and then
export const wantsUnlock = (reply: string) => savesSomething(reply) || wantsMac(reply) || wantsTask(reply) || /\[\s*UNLOCK\b/i.test(reply) || /\bUNLOCK\b/.test(reply);

type KV = { get(k: string): Promise<string | null>; put(k: string, v: string): Promise<void> };
export async function runOwnerTags(reply: string, kv: KV, fallback: (q: string) => Promise<string>, ticketsKey?: string): Promise<string> {
  const d = takeDone(reply);
  for (const said of d.done) {
    const list = await remembered(kv);
    const hit = matchItem(list.map((l, i) => ({ i: String(i), label: l.replace(/^\d{4}-\d\d-\d\d: /, "") })), said);
    if (hit) await kv.put("remember", JSON.stringify(list.filter((_, i) => String(i) !== hit.i)));
  }
  return (await runTags(d.reply, kv, fallback, ticketsKey)) || "Done.";
}
