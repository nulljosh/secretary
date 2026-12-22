import type { Env } from "./index.ts";
import { portfolio, spokenList } from "./ai.ts";
import { notify, sendSms, steer } from "./outbound.ts";
import { nameFor } from "./plan.ts";
import { xmlEscape } from "./voice.ts";

// Tools for an ElevenLabs agent: POST /agent/transfer, /agent/callback and /agent/projects, with JSON bodies.
// AGENT_KEY is its own secret, so what ElevenLabs holds can't place calls or send texts to anyone but Joshua.
// Each answer is a sentence telling the agent what happened.
export async function agentTool(req: Request, env: Env): Promise<Response> {
  if (!env.AGENT_KEY || req.headers.get("authorization") !== `Bearer ${env.AGENT_KEY}`) return new Response("unauthorized", { status: 401 });
  const url = new URL(req.url);
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const field = (k: string) => String(b[k] ?? "").trim().slice(0, 300);
  const from = field("from"), why = field("why");
  const who = from ? nameFor(env, from) : "an unknown caller";

  if (url.pathname === "/agent/projects") {
    const list = await portfolio(env);
    return new Response(list ? spokenList(list) : "The project list isn't available right now. It's at jaybulb.com.");
  }

  if (url.pathname === "/agent/callback") {
    const when = field("when");
    if (!when || !why) return new Response("missing when/why", { status: 400 });
    await notify(env, `Call back ${who} ${when}, ${why}`);
    return new Response("Saved for Joshua. Say you'll pass it on, without promising he'll call at that exact time.");
  }

  if (url.pathname === "/agent/transfer") {
    const sid = field("call_sid");
    if (!/^CA\w+$/.test(sid) || !why) return new Response("missing call_sid/why", { status: 400 });
    if (await env.CONVOS.get("quiet")) {
      await notify(env, `Urgent call from ${who}: ${why}`); // held until "quiet off"
      return new Response("Joshua isn't taking calls right now. The message is saved and he'll see it when he's back. Don't try again.");
    }
    // Moves the live Twilio call off the agent to ring Joshua. /voice/transferred handles him not picking up.
    const dial = `<Response><Dial timeout="20" callerId="${env.TWILIO_PHONE_NUMBER}" action="${xmlEscape(`${url.origin}/voice/transferred`)}">${env.OWNER_PHONE}</Dial></Response>`;
    if (!(await steer(env, sid, { Twiml: dial })).ok) return new Response("Couldn't connect to Joshua. Take a message instead.");
    await sendSms(env, env.OWNER_PHONE, `Urgent call from ${who}, ringing you now: ${why}`);
    return new Response("Ringing Joshua now.");
  }

  return new Response("not found", { status: 404 });
}
