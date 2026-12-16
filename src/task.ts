import type { Env } from "./index.ts";
import { feedStub } from "./live.ts";

// Bigger jobs on his Mac by phone. On a call he has proven with a code, Millie answers [TASK] and the app has Claude Code
// read one folder and write a plan (macos/Secretary/Helper.swift). The plan is texted to his real phone with its own code,
// and no file changes until that code comes back by text. The request is his own sentence, never the model's wording.
export const TASK_RULES =
  " For a bigger job on his files or code, when he asks you to have Claude do something or to build, fix, write or change something, reply only [TASK].";
export const wantsTask = (reply: string) => /\[\s*TASK\b/i.test(reply);

// His last real sentence: not the code, and not the note that it was right.
export const hisAsk = (history: { role: string; content: string }[]) =>
  history.filter((m) => m.role === "user" && !m.content.startsWith("(")).at(-1)?.content.slice(0, 600) ?? "";

export type Job = { id: string; text: string; state: "planning" | "waiting" | "running"; at: number; code?: string; misses: number };
const LASTS = 30 * 60_000;

// "go 123456", and whether it starts the job. keep: what to store, or null to forget it.
export const parseGo = (body: string) => body.trim().match(/^go\s+(\d{6})\W*$/i)?.[1] ?? null;
export function tryGo(job: Job | undefined, code: string, now: number): { go: boolean; keep: Job | null; say: string } {
  if (!job || job.state !== "waiting" || now - job.at > LASTS) return { go: false, keep: job?.state === "waiting" ? null : job ?? null, say: "No plan is waiting. Call me and ask again." };
  if (code === job.code) return { go: true, keep: { ...job, state: "running", code: undefined, at: now }, say: "" };
  if (job.misses >= 2) return { go: false, keep: null, say: "Wrong code three times, so I dropped that plan." };
  return { go: false, keep: { ...job, misses: job.misses + 1 }, say: "That's not the code for this plan." };
}
export const newCode = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
export const planText = (job: Job, plan: string) => `Plan for "${job.text.slice(0, 80)}": ${plan.slice(0, 900)}\n\nReply GO ${job.code} to start, or ignore this.`;

const ask = async (env: Env, path: string, body: unknown): Promise<string> => {
  if (!env.LIVE) return "I can't reach your Mac.";
  try {
    return (await (await feedStub(env.LIVE).fetch(`https://live/${path}`, { method: "POST", body: JSON.stringify(body) })).json<{ text: string }>()).text;
  } catch (e) {
    console.log("task failed:", String(e));
    return "I can't reach your Mac right now.";
  }
};
export const startTask = (env: Env, text: string) => ask(env, "task", { text });
export const goTask = (env: Env, code: string) => ask(env, "go", { code });
