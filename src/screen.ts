// Caller-ID spoof check from Twilio's StirVerstat param. Only a Failed result counts; no signature is common, so absent is fine.
export function isSpoofed(params: Record<string, string>): boolean {
  return (params.StirVerstat ?? "").startsWith("TN-Validation-Failed");
}

// Family by name, {"mom":"+1..."}, kept as a Cloudflare secret because this repo is public.
// Joshua can use the names in plan, confirm and reply, and Millie greets them (FAMILY in prompts.ts).
export function contacts(env: { CONTACTS?: string }): Record<string, string> {
  try {
    return JSON.parse(env.CONTACTS || "{}");
  } catch {
    console.log("CONTACTS is not valid JSON");
    return {};
  }
}
export const whoIs = (env: { CONTACTS?: string }, number: string) => Object.entries(contacts(env)).find(([, n]) => n === number)?.[0];

// Owner texts like "block 604-555-1234" or "unblock +16045551234". Anything else returns null and goes to the AI.
export function parseOwnerCommand(body: string): { action: "block" | "unblock"; number: string } | null {
  const m = body.trim().match(/^(block|unblock)\s+(.+)$/i);
  if (!m) return null;
  const action = m[1].toLowerCase() as "block" | "unblock";
  const number = toE164(m[2]);
  return number ? { action, number } : null;
}

// "call 604-555-1234 ask about their hours": the number, then the goal in Joshua's words.
export function parseCallCommand(body: string): { number: string; goal: string } | null {
  const m = body.trim().match(/^call\s+(\+?[\d\s().-]{8,20}?)\s+([a-z].+)$/is);
  const number = m && toE164(m[1]);
  return number ? { number, goal: m[2].trim() } : null;
}

function toE164(raw: string): string | null {
  const digits = raw.trim().replace(/\D/g, "");
  if (raw.trim().startsWith("+")) return digits.length >= 8 && digits.length <= 15 ? "+" + digits : null;
  if (digits.length === 10) return "+1" + digits;
  if (digits.length === 11 && digits[0] === "1") return "+" + digits;
  return null;
}

// Blocklist lives in KV as block:<E.164 number>.
export async function isBlocked(kv: { get(key: string): Promise<string | null> }, number: string): Promise<boolean> {
  return (await kv.get(`block:${number}`)) !== null;
}

export async function applyOwnerCommand(
  kv: { put(k: string, v: string): Promise<void>; delete(k: string): Promise<void> },
  cmd: { action: "block" | "unblock"; number: string },
): Promise<string> {
  if (cmd.action === "block") {
    await kv.put(`block:${cmd.number}`, "1");
    return `Blocked ${cmd.number}. They get no replies and calls won't ring.`;
  }
  await kv.delete(`block:${cmd.number}`);
  return `Unblocked ${cmd.number}.`;
}

// Owner texts "reply see you at 7" (goes to whoever texted last) or "reply 604-555-1234 see you at 7".
export function parseReply(body: string): { number: string | null; text: string } | null {
  const m = body.trim().match(/^reply\s+(.+)$/is);
  if (!m) return null;
  const n = m[1].match(/^(\+?[\d().-]{10,16})\s+(.+)$/s);
  const number = n && toE164(n[1]);
  return number ? { number, text: n![2].trim() } : { number: null, text: m[1].trim() };
}

// Owner texts "status free tonight, movie tomorrow?" so Millie can say if he's around; "status clear" wipes it.
// ponytail: manual status, sync his calendar's free/busy into this key if typing it gets old.
export function parseStatus(body: string): string | null {
  const m = body.trim().match(/^status\s+(.+)$/is);
  return m ? m[1].trim() : null;
}

export async function applyStatus(
  kv: { put(k: string, v: string, o?: { expirationTtl: number }): Promise<void>; delete(k: string): Promise<void> },
  text: string,
): Promise<string> {
  if (/^clear\W*$/i.test(text)) {
    await kv.delete("status");
    return "Status cleared.";
  }
  await kv.put("status", `${text} (set ${new Date().toISOString().slice(0, 16)}Z)`, { expirationTtl: 86400 });
  return `Status set for 24h: ${text}`;
}

// Millie tags a booked callback as [CALLBACK: when | why]. Strip it from what the caller sees and hand it to Joshua.
export function takeCallback(reply: string): { reply: string; callback: { when: string; why: string } | null } {
  const m = reply.match(/\[CALLBACK:\s*([^|\]]+)\|\s*([^\]]+)\]/i) ?? reply.match(/\bCALLBACK:\s*([^|\]\n]+)\|\s*([^\]\n.?!]+)\]?[.?!]?/); // models drop the brackets now and then
  if (!m) return { reply, callback: null };
  const at = reply.indexOf(m[0]), before = reply.slice(0, at).trim().replace(/,$/, "."), after = reply.slice(at + m[0].length).trim();
  return { reply: `${before} ${after}`.trim(), callback: { when: m[1].trim(), why: m[2].trim() } };
}
