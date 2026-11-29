import type { Env } from "./index.ts";
import { askClaude } from "./ai.ts";
import { cleanTranscript } from "./transcript.ts";
// Long-term memory per caller: one short note in KV at mem:<E.164 number>, so Millie remembers people who call back.
export const MEMORY_TTL = 86400 * 30;

// Texts that only ask to be forgotten. Anything longer goes to the AI as normal.
export function isForget(body: string): boolean {
  const text = body.trim().replace(/[.!?,;:]+$/, "").trim();
  return /^(forget(\s+me)?|delete\s+my\s+data|erase\s+me)$/i.test(text);
}

export async function recall(kv: { get(k: string): Promise<string | null> }, number: string): Promise<string> {
  const note = ((await kv.get(`mem:${number}`)) ?? "").trim();
  if (!note) return "";
  return ` What you remember about this person from earlier conversations: ${note}`;
}

const REWRITE =
  "You keep a short memory note about one caller for an AI receptionist. Rewrite the note about this caller in under 300 characters of plain text: their name if given, who they are, what they wanted, anything promised to them. Drop small talk. Never include card numbers, PINs, passwords or other secrets. Reply with only the note.";

// Failures are swallowed: a missed note is better than a crashed call.
export async function remember(
  kv: { put(k: string, v: string, o?: { expirationTtl: number }): Promise<void> },
  ask: (system: string, text: string) => Promise<string>,
  number: string,
  oldNote: string,
  exchange: string,
): Promise<void> {
  let note = "";
  try {
    note = (await ask(REWRITE, `Old note: ${oldNote.trim() || "none"}\n\nLatest conversation:\n${exchange}`)).trim().slice(0, 300);
  } catch {
    return;
  }
  if (!note) return;
  await kv.put(`mem:${number}`, note, { expirationTtl: MEMORY_TTL });
}

export async function forget(kv: { delete(k: string): Promise<void> }, number: string): Promise<string> {
  await kv.delete(`mem:${number}`);
  return "Done. I've forgotten our past conversations.";
}

// Rewrite the caller's 30-day note from the latest thread, after the reply has gone out.
export async function note(env: Env, from: string, history: { role: string; content: string }[]) {
  const exchange = cleanTranscript(history).map((m) => `${m.who === "millie" ? "Millie" : "Caller"}: ${m.text}`).join("\n");
  const ask = (system: string, text: string) => askClaude(env, system, [{ role: "user", content: text }]);
  await remember(env.CONVOS, ask, from, (await env.CONVOS.get(`mem:${from}`)) ?? "", exchange);
}
