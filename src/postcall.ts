// ElevenLabs' post-call webhook: check it really is them, and turn their payload into a call like Twilio's.

const AGE = 30 * 60; // seconds a signature stays good

// The ElevenLabs-Signature header is "t=<unix seconds>,v0=<hex HMAC-SHA256 of t.body>".
export async function signedByElevenLabs(header: string, body: string, secret: string, now = Date.now()): Promise<boolean> {
  const part = Object.fromEntries(header.split(",").map((p) => p.trim().split("=")));
  if (!part.t || !part.v0 || !(Math.abs(now / 1000 - Number(part.t)) <= AGE)) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(`${part.t}.${body}`));
  return part.v0 === [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type PostCall = {
  type?: string;
  data?: {
    conversation_id?: string;
    transcript?: { role: string; message?: string | null }[];
    metadata?: { phone_call?: { direction?: string; external_number?: string; agent_number?: string; call_sid?: string } | null };
    conversation_initiation_client_data?: { dynamic_variables?: Record<string, unknown> };
  };
};

// Null for anything that isn't a finished call's transcript. Who called comes from the phone details, or from the
// system variables when the call was registered through the Worker. ours: the Secretary number.
export function parsePostCall(event: PostCall, ours: string) {
  const d = event.data;
  if (event.type !== "post_call_transcription" || !d?.conversation_id) return null;
  const phone = d.metadata?.phone_call, vars = d.conversation_initiation_client_data?.dynamic_variables ?? {};
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const outbound = phone?.direction === "outbound";
  const them = phone?.external_number || text(vars.system__caller_id);
  const us = phone?.agent_number || text(vars.system__called_number) || ours;
  return {
    id: d.conversation_id,
    call: {
      CallSid: phone?.call_sid || text(vars.system__call_sid) || d.conversation_id,
      From: outbound ? us : them,
      To: outbound ? them : us,
      CallStatus: "completed",
    },
    outbound,
    history: (d.transcript ?? []).filter((m) => m.message).map((m) => ({ role: m.role === "agent" ? ("assistant" as const) : ("user" as const), content: m.message! })),
  };
}
