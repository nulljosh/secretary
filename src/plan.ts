import type { Env } from "./index.ts";
import { sendSms, notify, loadHistory, saveHistory, ownerReply } from "./outbound.ts";
import { parseReply, parseStatus, applyStatus } from "./screen.ts";

// Names Joshua can use instead of numbers in plan, confirm and reply.
export const CONTACTS: Record<string, string> = { mom: "+16045550101", dad: "+16042400180" };

// How a number reads in a text to Joshua: Mom, or 604 555 0199.
export function nameFor(number: string): string {
  const who = Object.entries(CONTACTS).find(([, n]) => n === number)?.[0];
  if (who) return who[0].toUpperCase() + who.slice(1);
  return /^\+1\d{10}$/.test(number) ? number.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "$1 $2 $3") : number || "Unknown number";
}

type Plan = { q: string; who: Record<string, string | null> };
const TTL = { expirationTtl: 86400 * 2 };

// "plan mom, dad Wildwood tomorrow at 4 or 7?" -> who to ask and what to ask them.
export function parsePlan(body: string): { numbers: string[]; q: string } | null {
  const m = body.trim().match(/^plan\s+(.+)$/is);
  if (!m) return null;
  const words = m[1].split(/\s+/);
  const numbers: string[] = [];
  let i = 0;
  for (; i < words.length; i++) {
    const names = words[i].split(",").filter(Boolean);
    const nums = names.map((n) => CONTACTS[n.toLowerCase()] ?? toE164(n));
    if (!names.length || nums.some((n) => !n)) break;
    numbers.push(...(nums as string[]));
  }
  const q = words.slice(i).join(" ").trim();
  return numbers.length && q ? { numbers: [...new Set(numbers)], q } : null;
}

export function parseConfirm(body: string): string | null {
  const m = body.trim().match(/^confirm\s+(.+)$/is);
  return m ? m[1].trim() : null;
}

function toE164(raw: string): string | null {
  const d = raw.replace(/\D/g, "");
  if (raw.startsWith("+") && d.length >= 8) return "+" + d;
  if (d.length === 10) return "+1" + d;
  if (d.length === 11 && d[0] === "1") return "+" + d;
  return null;
}

const nameOf = (n: string) => Object.keys(CONTACTS).find((k) => CONTACTS[k] === n) ?? n;

// Text someone as Millie and drop it into their thread so she has context when they answer.
async function textAs(env: Env, to: string, text: string) {
  const res = await sendSms(env, to, text);
  if (res.ok) await saveHistory(env, to, [...(await loadHistory(env, to)), { role: "user", content: "(Millie texted first)" }, { role: "assistant", content: text }]);
  return res.ok;
}

// ponytail: one open plan at a time; a new plan replaces the old one. Key plans by id if Joshua runs several at once.
export async function startPlan(env: Env, p: { numbers: string[]; q: string }): Promise<string> {
  const plan: Plan = { q: p.q, who: Object.fromEntries(p.numbers.map((n) => [n, null])) };
  await env.CONVOS.put("plan", JSON.stringify(plan), TTL);
  const sent = await Promise.all(p.numbers.map((n) => textAs(env, n, `Hi, it's Millie for Joshua. ${p.q}`)));
  const failed = p.numbers.filter((_, i) => !sent[i]).map(nameOf);
  return `Asked ${p.numbers.map(nameOf).join(", ")}. I'll text you when everyone answers.` + (failed.length ? ` Couldn't reach ${failed.join(", ")}.` : "");
}

// An inbound text from someone in the open plan counts as their answer; once all are in, Joshua gets the roundup.
export async function recordAnswer(env: Env, from: string, body: string) {
  const raw = await env.CONVOS.get("plan");
  if (!raw) return;
  const plan: Plan = JSON.parse(raw);
  if (!(from in plan.who) || plan.who[from] !== null) return;
  plan.who[from] = body.slice(0, 300);
  await env.CONVOS.put("plan", JSON.stringify(plan), TTL);
  if (Object.values(plan.who).every((a) => a !== null))
    await notify(env, `Everyone answered "${plan.q}": ` + Object.entries(plan.who).map(([n, a]) => `${nameOf(n)}: ${a}`).join(" | ") + `. Text "confirm <final plan>" to tell them all.`);
}

export async function confirmPlan(env: Env, text: string): Promise<string> {
  const raw = await env.CONVOS.get("plan");
  if (!raw) return "No open plan. Start one with plan <names> <question>.";
  const who = Object.keys((JSON.parse(raw) as Plan).who);
  await Promise.all(who.map((n) => textAs(env, n, `Millie here, it's set: ${text}`)));
  await env.CONVOS.delete("plan");
  return `Told ${who.map(nameOf).join(", ")}: ${text}`;
}

// Joshua's plan, confirm, reply and status texts in one place, so index.ts stays small. Null means it wasn't one of them.
export async function ownerPlanCommand(env: Env, body: string): Promise<string | null> {
  const p = parsePlan(body);
  if (p) return startPlan(env, p);
  const c = parseConfirm(body);
  if (c) return confirmPlan(env, c);
  const r = parseReply(body);
  if (r) return ownerReply(env, r);
  const st = parseStatus(body);
  return st ? applyStatus(env.CONVOS, st) : null;
}
