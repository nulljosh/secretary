// Temida case briefs for outbound calls to Joshua's lawyers.
// Privacy rules, all enforced here:
// - Read only: a scoped jaybulb-api key that can GET brief_data for Joshua alone (BRIEF_READ_KEY).
// - Owner only, two factor: "brief ..." from OWNER_PHONE sends a one-time code to OWNER_PHONE; nothing dials until he texts it back.
//   A spoofed sender never sees the code.
// - Pinned recipient: Millie only calls a phone number listed on that lawyer's contacts in the same case.
// - Safe summary: title, dates, open to-dos and the lawyer's name. Never facts, witnesses, scenarios, damages or strategy.
// - The brief lives in KV under brief:<CallSid> for the call only, never in a Twilio URL, and is deleted when the call ends.

type KV = {
  get(k: string): Promise<string | null>;
  put(k: string, v: string, o?: { expirationTtl: number }): Promise<void>;
  delete(k: string): Promise<void>;
};

export type Contact = { href?: string; kind?: string; label?: string; primary?: boolean };
export type Lawyer = { id?: string; name?: string; sub?: string; status?: string; contacts?: Contact[] };
type CaseSlot = { file: string; prefix: string };

// Same slots and key prefixes as temida/web/script.js CASES().
export const SLOTS: CaseSlot[] = [
  { file: "CASE-0001", prefix: "" },
  { file: "CASE-0002", prefix: "FAMILY_" },
  { file: "CASE-0003", prefix: "MUNI_" },
  { file: "CASE-0004", prefix: "BYLAW_" },
];

// "brief 2 smith ask if the hearing date moved": case slot (1-4 or CASE-0002), a word of the lawyer's name, then the goal.
export function parseBriefCommand(body: string): { slot: number; lawyer: string; goal: string } | null {
  const m = body.trim().match(/^brief\s+(?:case-?0*)?([1-4])\s+(\S+)\s+(.{3,})$/is);
  return m ? { slot: Number(m[1]) - 1, lawyer: m[2].toLowerCase(), goal: m[3].trim() } : null;
}

export function isCode(body: string): string | null {
  const m = body.trim().match(/^(\d{6})$/);
  return m ? m[1] : null;
}

export function lawyersOf(cases: Record<string, unknown>, slot: number): Lawyer[] {
  const l = cases[`${SLOTS[slot].prefix}LAWYERS`];
  return Array.isArray(l) ? (l as Lawyer[]) : [];
}

export function findLawyer(list: Lawyer[], word: string): Lawyer | null {
  const hits = list.filter((l) => (l.name ?? "").toLowerCase().includes(word));
  return hits.length === 1 ? hits[0] : null;
}

// The lawyer's own phone, from their tel: contacts only. Primary first.
export function lawyerPhone(l: Lawyer): string | null {
  const tels = (l.contacts ?? []).filter((c) => (c.href ?? "").startsWith("tel:"));
  tels.sort((a, b) => Number(!!b.primary) - Number(!!a.primary));
  for (const c of tels) {
    const raw = c.href!.slice(4);
    const d = raw.replace(/\D/g, "");
    if (raw.trim().startsWith("+") && d.length >= 8 && d.length <= 15) return "+" + d;
    if (d.length === 10) return "+1" + d;
    if (d.length === 11 && d[0] === "1") return "+" + d;
  }
  return null;
}

const clip = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// Only these fields ever leave Temida. Everything else in the case is never read.
export function safeSummary(cases: Record<string, unknown>, slot: number, lawyer: Lawyer): string {
  const p = SLOTS[slot].prefix;
  const title = clip(cases.TITLE, 80) || SLOTS[slot].file;
  const timeline = (Array.isArray(cases[`${p}TIMELINE`]) ? (cases[`${p}TIMELINE`] as { when?: string; label?: string }[]) : [])
    .filter((t) => t && t.when && t.label)
    .slice(-6)
    .map((t) => `${clip(t.when, 20)}: ${clip(t.label, 100)}`);
  // Everything still open, most important first (same order as Temida's own list).
  const todo = (Array.isArray(cases[`${p}CHECKLIST`]) ? (cases[`${p}CHECKLIST`] as { label?: string; done?: boolean; lev?: number }[]) : [])
    .filter((c) => c && c.label && !c.done)
    .sort((a, b) => (b.lev ?? 0) - (a.lev ?? 0))
    .slice(0, 15)
    .map((c) => clip(c.label, 100));
  return [
    `File ${SLOTS[slot].file}, ${title}.`,
    `Calling ${clip(lawyer.name, 60)}${lawyer.sub ? ` (${clip(lawyer.sub, 60)})` : ""}.`,
    timeline.length ? `Key dates: ${timeline.join("; ")}.` : "",
    todo.length ? `Open items: ${todo.join("; ")}.` : "",
  ].filter(Boolean).join(" ").slice(0, 2000);
}

export async function fetchCases(env: { BRIEF_READ_KEY?: string; BRIEF_API?: string }): Promise<Record<string, unknown>> {
  if (!env.BRIEF_READ_KEY) throw new Error("no BRIEF_READ_KEY");
  const r = await fetch(`${env.BRIEF_API ?? "https://api.jaybulb.com"}/rest/brief_data?key=eq.cases&select=value`, {
    headers: { "x-read-key": env.BRIEF_READ_KEY, "User-Agent": "secretary" },
  });
  if (!r.ok) throw new Error(`brief_data ${r.status}`);
  const rows = await r.json<{ value: Record<string, unknown> }[]>();
  if (!rows[0]?.value) throw new Error("no cases row");
  const cases = rows[0].value;
  // Ticks Joshua makes in the app live in brief_checklist (CASE-0001's list), not in the cases row.
  const t = await fetch(`${env.BRIEF_API ?? "https://api.jaybulb.com"}/rest/brief_checklist?select=item_index,completed`, {
    headers: { "x-read-key": env.BRIEF_READ_KEY, "User-Agent": "secretary" },
  });
  if (t.ok) applyTicks(cases, await t.json<{ item_index: number; completed: boolean }[]>());
  return cases;
}

export function applyTicks(cases: Record<string, unknown>, ticks: { item_index: number; completed: boolean }[]) {
  const list = Array.isArray(cases.CHECKLIST) ? (cases.CHECKLIST as { i?: string; done?: boolean }[]) : [];
  for (const r of ticks) {
    const it = list.find((x) => x.i === String(r.item_index));
    if (it) it.done = !!r.completed;
  }
}

export type Pending = { slot: number; lawyer: string; goal: string; code: string; tries: number };

// Step 1: owner asked. Store the request and a fresh code for 10 minutes; the caller texts the code to OWNER_PHONE.
export async function startBrief(kv: KV, req: { slot: number; lawyer: string; goal: string }, code = newCode()): Promise<string> {
  await kv.put("brief:pending", JSON.stringify({ ...req, code, tries: 0 } satisfies Pending), { expirationTtl: 600 });
  return code;
}

// Step 2: owner texted a code. Returns the pending request once on a match; three misses wipes it.
export async function confirmBrief(kv: KV, code: string): Promise<Pending | "wrong" | null> {
  const raw = await kv.get("brief:pending");
  if (!raw) return null;
  const p = JSON.parse(raw) as Pending;
  if (p.code === code) {
    await kv.delete("brief:pending");
    return p;
  }
  if (++p.tries >= 3) await kv.delete("brief:pending");
  else await kv.put("brief:pending", JSON.stringify(p), { expirationTtl: 600 });
  return "wrong";
}

export function newCode(): string {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  return String(n).padStart(6, "0");
}

// Notes Millie saves to Joshua's Temida journal (add only; the key can't change or delete anything).
// Tagged "CASE-000N Millie note:" so the next brief reads back only these, never the rest of his journal.
const noteTag = (slot: number) => `${SLOTS[slot].file} Millie note:`;

export function takeNotes(reply: string): { reply: string; notes: string[] } {
  const notes: string[] = [];
  const out = reply.replace(/\[NOTE:\s*([^\]]+)\]/gi, (_, n: string) => (notes.push(clip(n, 300)), "")).replace(/\s{2,}/g, " ").trim();
  return { reply: out, notes: notes.filter(Boolean) };
}

type BriefEnv = { BRIEF_READ_KEY?: string; BRIEF_API?: string };
const api = (env: BriefEnv) => env.BRIEF_API ?? "https://api.jaybulb.com";

export async function saveNote(env: BriefEnv, slot: number, note: string): Promise<void> {
  const r = await fetch(`${api(env)}/rest/brief_journal`, {
    method: "POST",
    headers: { "x-read-key": env.BRIEF_READ_KEY ?? "", "User-Agent": "secretary", "content-type": "application/json" },
    body: JSON.stringify({ date: new Date().toISOString().slice(0, 10), text: `${noteTag(slot)} ${clip(note, 300)}` }),
  });
  if (!r.ok) throw new Error(`brief_journal ${r.status}`);
}

export async function fetchNotes(env: BriefEnv, slot: number): Promise<string[]> {
  const q = new URLSearchParams({ text: `like.${noteTag(slot)}*`, select: "date,text", order: "created_at.desc", limit: "12" });
  const r = await fetch(`${api(env)}/rest/brief_journal?${q}`, { headers: { "x-read-key": env.BRIEF_READ_KEY ?? "", "User-Agent": "secretary" } });
  if (!r.ok) return [];
  const rows = await r.json<{ date: string; text: string }[]>();
  return rows.map((n) => `${n.date}: ${n.text.slice(noteTag(slot).length).trim()}`);
}

// The live brief for one call: which case, and the text Millie works from (summary plus notes, newest kept).
export type LiveBrief = { slot: number; text: string };

export function withNotes(summary: string, notes: string[]): string {
  if (!notes.length) return summary;
  return `${summary} Updates from Joshua, newer than everything above, trust these over it: ${notes.join("; ")}.`.slice(0, 2400);
}
