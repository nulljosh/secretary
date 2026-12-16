import { callHistory, isCall, keepCallHistory } from "./turn.ts";
import type { Env } from "./index.ts";
import { transcriptSig } from "./transcript.ts";
import { openingError } from "./prompts.ts";
import { feed } from "./live.ts";

// Place an outbound call toward a goal. Used by /call/start and by Joshua texting "call <number> <goal>".
// hush: a case brief call, which the live feed lists without a word of what was said.
export async function dial(env: Env, origin: string, to: string, goal: string, hush = false): Promise<{ res: Response; data: Record<string, string> }> {
  const bad = openingError(goal);
  if (bad) return { res: new Response(null, { status: 400 }), data: { message: bad } };
  const voiceUrl = `${origin}/voice/outbound?goal=${encodeURIComponent(goal)}`;
  const body = new URLSearchParams({
    To: to,
    From: env.TWILIO_PHONE_NUMBER,
    Url: voiceUrl,
    StatusCallback: `${origin}/voice/status`,
    // Twilio listens for a voicemail beep while she talks, so a person never waits on it. See /voice/machine.
    MachineDetection: "DetectMessageEnd",
    AsyncAmd: "true",
    AsyncAmdStatusCallback: `${origin}/voice/machine`,
    TimeLimit: "2700", // 45 minutes covers a long hold, and caps the hold loop's cost
  });

  const res = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Calls.json`,
    {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        authorization: "Basic " + btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`),
      },
      body,
    }
  );
  const data = await res.json<Record<string, string>>();
  // The goal is kept a day so the end-of-call text can report against it; live is the read-along link.
  if (data.sid) {
    await Promise.all([
      env.CONVOS.put(`goal0:${data.sid}`, goal, { expirationTtl: 86400 }),
      feed(env, { sid: data.sid, start: { dir: "out", who: to, private: hush } }),
    ]);
    data.live = await transcriptUrl(env, origin, data.sid);
  }
  return { res, data };
}

// Changes a call that's under way: a new page to read from, or hang up.
export const steer = (env: Env, sid: string, change: Record<string, string>) =>
  fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Calls/${sid}.json`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", authorization: "Basic " + btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`) },
    body: new URLSearchParams(change),
  });

// Left after the beep. It never says why she's calling, because anyone could play it back.
export const VOICEMAIL = "Hi, this is Millie, an AI assistant calling for Joshua Trommel. Please call or text him back at this number, 604 262 1424. Thank you, goodbye.";

// TRIGGER_SECRET, or a second machine's own key (MACHINE_TRIGGER), so a new Mac never needs the main secret rotated.
export const triggerOk = (auth: string, env: Pick<Env, "TRIGGER_SECRET" | "MACHINE_TRIGGER">) =>
  [env.TRIGGER_SECRET, env.MACHINE_TRIGGER].some((k) => !!k && auth === `Bearer ${k}`);

export async function startOutboundCall(req: Request, env: Env): Promise<Response> {
  const auth = req.headers.get("authorization") ?? "";
  if (!triggerOk(auth, env)) return new Response("unauthorized", { status: 401 });

  let to: string, goal: string;
  try {
    ({ to, goal } = await req.json<{ to: string; goal: string }>());
  } catch {
    return new Response("invalid json", { status: 400 });
  }
  if (!to || !goal) return new Response("missing to/goal", { status: 400 });
  const { res, data } = await dial(env, new URL(req.url).origin, to, goal);
  return new Response(JSON.stringify(data), {
    status: res.status,
    headers: { "content-type": "application/json" },
  });
}

export async function transcriptUrl(env: Env, origin: string, sid: string) {
  return `${origin}/t/${sid}.${await transcriptSig(env.TRIGGER_SECRET, sid)}`;
}

export async function sendSms(env: Env, to: string, text: string) {
  return fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: "Basic " + btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`),
    },
    body: new URLSearchParams({ To: to, From: env.TWILIO_PHONE_NUMBER, Body: text }),
  });
}

export async function sendOutboundSms(req: Request, env: Env): Promise<Response> {
  const auth = req.headers.get("authorization") ?? "";
  if (!triggerOk(auth, env)) return new Response("unauthorized", { status: 401 });

  let to: string, text: string;
  try {
    ({ to, body: text } = await req.json<{ to: string; body: string }>());
  } catch {
    return new Response("invalid json", { status: 400 });
  }
  if (!to || !text) return new Response("missing to/body", { status: 400 });

  const res = await sendSms(env, to, text);
  // Start or extend their thread, so Millie knows what she asked when they text back.
  if (res.ok) await saveHistory(env, to, [...(await loadHistory(env, to)), { role: "user", content: "(Millie texted first)" }, { role: "assistant", content: text }]);
  const data = await res.json();
  return new Response(JSON.stringify(data), {
    status: res.status,
    headers: { "content-type": "application/json" },
  });
}

// Texts to Joshua. In quiet hours they are held (a week at most) and sent as one digest when he texts "quiet off".
export async function notify(env: Env, text: string) {
  if (!(await env.CONVOS.get("quiet"))) return sendSms(env, env.OWNER_PHONE, text);
  const held: string[] = JSON.parse((await env.CONVOS.get("held")) ?? "[]");
  held.push(`${new Date().toLocaleTimeString("en-CA", { timeZone: "America/Vancouver", timeStyle: "short" })} ${text}`);
  await env.CONVOS.put("held", JSON.stringify(held), { expirationTtl: 86400 * 7 });
}

export async function setQuiet(env: Env, on: boolean): Promise<string[]> {
  if (on) {
    await env.CONVOS.put("quiet", "1");
    return ["Quiet hours on. Urgent calls take a message instead of ringing you, and forwards wait until you text quiet off."];
  }
  const held: string[] = JSON.parse((await env.CONVOS.get("held")) ?? "[]");
  await Promise.all([env.CONVOS.delete("quiet"), env.CONVOS.delete("held")]);
  if (!held.length) return ["Quiet hours off. Nothing came in."];
  // ponytail: one text per 1500 chars, Twilio's cap is 1600
  const out = [`Quiet hours off. ${held.length} while you were away:`];
  for (const h of held) out[out.length - 1].length + h.length < 1500 ? (out[out.length - 1] += `\n${h}`) : out.push(h);
  return out;
}

// Joshua's "reply" command: text the given number, or whoever texted last, and keep it in their thread for context.
export async function ownerReply(env: Env, rep: { number: string | null; text: string }): Promise<string> {
  const to = rep.number ?? (await env.CONVOS.get("last"));
  if (!to) return "No one has texted lately. Use reply <number> <message>.";
  if (!(await sendSms(env, to, rep.text)).ok) return `Couldn't send to ${to}.`;
  const h = await loadHistory(env, to);
  if (h.length) await saveHistory(env, to, [...h, { role: "assistant", content: rep.text }]);
  return `Sent to ${to}.`;
}

// Per-caller (or per-call) thread, an hour at a time.
export async function loadHistory(env: Env, callSid: string) {
  if (isCall(env, callSid)) return callHistory(env, callSid);
  const raw = await env.CONVOS.get(callSid);
  return raw ? (JSON.parse(raw) as { role: "user" | "assistant"; content: string }[]) : [];
}

export async function saveHistory(env: Env, callSid: string, history: unknown) {
  if (isCall(env, callSid)) return keepCallHistory(env, callSid, history);
  await env.CONVOS.put(callSid, JSON.stringify(history), { expirationTtl: 3600 });
}
