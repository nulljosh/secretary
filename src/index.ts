export interface Env {
  CONVOS: KVNamespace;
  AI: Ai;
  LIVE?: DurableObjectNamespace; // the live call feed, src/live.ts
  CALL?: DurableObjectNamespace; // one per call: its history and the answer she is working on, src/turn.ts
  ANTHROPIC_API_KEY?: string;
  GEMINI_API_KEY?: string;
  ELEVENLABS_API_KEY?: string;
  ELEVENLABS_VOICE: string;
  ELEVENLABS_WEBHOOK_SECRET?: string; // signs the post-call webhook to /el/postcall
  TWILIO_AUTH_TOKEN: string;
  TWILIO_ACCOUNT_SID: string;
  TWILIO_PHONE_NUMBER: string;
  TRIGGER_SECRET: string;
  MACHINE_TRIGGER?: string;
  OWNER_PHONE: string;
  CONTACTS?: string; // family by name, as JSON
  BRIEF_READ_KEY?: string; // jaybulb-api key that can only GET Joshua's Temida brief_data
  BRIEF_API?: string;
  BRIEF_TRIGGER?: string; // bearer for POST /brief/me, which only calls OWNER_PHONE
  AGENT_KEY?: string; // bearer for the agent tools, src/agent.ts
  TICKETMASTER_API_KEY?: string; // free key for "what's on tonight" ([EVENTS], src/extras.ts)
}

import { PICKED_UP, transcriptSig, renderTranscript, cleanTranscript, renderInbox, noReplySummary } from "./transcript.ts";
import { isForget, forget, note } from "./memory.ts";
import { signedByElevenLabs, parsePostCall } from "./postcall.ts";
import { isSpoofed, parseOwnerCommand, parseCallCommand, takeCallback, isBlocked, applyOwnerCommand } from "./screen.ts";
import { isApprovedOrder, declinedOrder, ownerBriefPrompt } from "./prompts.ts";
import { refreshCalendar } from "./calendar.ts";
import { runTags, remembered } from "./extras.ts";
import { parseBriefCommand, isCode, startBrief, confirmBrief, fetchCases, lawyersOf, findLawyer, lawyerPhone, safeSummary, SLOTS, takeNotes, saveNote, fetchNotes, withNotes, type LiveBrief, openItems, matchItem, takeDone, tickItem, noteSettles } from "./cases.ts";
import { askClaude, inboundPrompt, quickAnswer, timed } from "./ai.ts";
import { attested, codeFor, passFor, runOwnerTags, savesSomething, spokenDigits, TRIES } from "./owner.ts";
import { deskPass, macAsk, useMac, wantsMac } from "./desk.ts";
import { goTask, hisAsk, parseGo, startTask, wantsTask } from "./task.ts";
import { nameFor, ownerPlanCommand, recordAnswer } from "./plan.ts";
import { dial, startOutboundCall, transcriptUrl, sendSms, sendOutboundSms, notify, setQuiet, loadHistory, saveHistory, steer, VOICEMAIL } from "./outbound.ts";
import { feed, liveCall, openFeed, sayNow, type LiveEvent } from "./live.ts";
export { parsePortfolio } from "./ai.ts";
export { LiveFeed } from "./live.ts";
export { CallTurn } from "./turn.ts";
export { spokenCap, xmlEscape } from "./voice.ts";
export { isGoodbye, orderLines } from "./lines.ts";
import { speak, spokenCap, xmlEscape } from "./voice.ts";
import { isBye, isGoodbye, orderLines, STILL_THERE } from "./lines.ts";
import { answer, claim, headStart, unclaim } from "./turn.ts";
import { agentTool } from "./agent.ts";

// A confirmed brief: read the case (read only), call the lawyer's own listed number, keep the brief in KV for this call only.
async function briefCall(env: Env, origin: string, code: string): Promise<string> {
  const p = await confirmBrief(env.CONVOS, code);
  if (!p) return "No brief is waiting. Text brief <case 1 to 4> <lawyer> <goal> first.";
  if (p === "wrong") return "Wrong code. Three misses cancels the brief.";
  return placeBrief(env, origin, p);
}

async function placeBrief(env: Env, origin: string, p: { slot: number; lawyer: string; goal: string }): Promise<string> {
  let cases: Record<string, unknown>;
  try {
    cases = await fetchCases(env);
  } catch (e) {
    console.log("brief fetch failed:", String(e));
    return "Couldn't read Temida, so no call was placed.";
  }
  const file = SLOTS[p.slot].file;
  const notes = await fetchNotes(env, p.slot);
  const keep = (sid: string, who: { name?: string; sub?: string }) =>
    env.CONVOS.put(`brief:${sid}`, JSON.stringify({ slot: p.slot, text: withNotes(safeSummary(cases, p.slot, who), notes), items: openItems(cases, p.slot) } satisfies LiveBrief), { expirationTtl: 3600 });
  // "me" calls Joshua's own phone (fixed in config, so it can't be redirected) to brief him.
  if (p.lawyer === "me") {
    const { data } = await dial(env, origin, env.OWNER_PHONE, p.goal, true);
    if (!data.sid) return `Couldn't place the call: ${data.message ?? "unknown error"}`;
    await keep(data.sid, { name: "Joshua" });
    return `Calling you about ${file} now.`;
  }
  const lawyer = findLawyer(lawyersOf(cases, p.slot), p.lawyer);
  if (!lawyer) return `No single lawyer matching "${p.lawyer}" on ${file}. No call placed.`;
  const to = lawyerPhone(lawyer);
  if (!to) return `${lawyer.name} has no phone number in Temida. No call placed.`;
  const { data } = await dial(env, origin, to, p.goal, true);
  if (!data.sid) return `Couldn't place the call: ${data.message ?? "unknown error"}`;
  await keep(data.sid, lawyer);
  return `Calling ${lawyer.name} about ${file} now. Read along: ${data.live}`;
}

// ponytail: HMAC verify only, no timestamp/replay window — add if abuse shows up

export async function verifyTwilioSignature(req: Request, env: Env, url: string, params: Record<string, string>) {
  const signature = req.headers.get("x-twilio-signature");
  if (!signature) return false;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(env.TWILIO_AUTH_TOKEN),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"]
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  const expected = btoa(String.fromCharCode(...new Uint8Array(mac)));
  return expected === signature;
}

// Half heard words go to the same address as the answer, so she can start thinking about the same turn.
const heardBy = (action: string) => action.replace("/voice/gather", "/voice/partial");

const gather = (action: string, inner: string, o: { fr?: boolean; pause?: number; wait: number; barge?: boolean }) =>
  `<Gather input="speech dtmf" numDigits="1" hints="${o.fr ? "" : "français, francais, French"}" action="${action}" language="${o.fr ? "fr-CA" : "en-US"}" speechTimeout="${o.pause ?? 2}" speechModel="${o.fr ? "default" : "phone_call"}" timeout="${o.wait}" bargeIn="${o.barge ?? true}" partialResultCallback="${heardBy(action)}">${inner}</Gather>`;

// Speak, then listen. Talking over her stops her (src/turn.ts works out how much they heard), and one "are you still
// there" comes before hanging up, so a pause never ends the call.
// fr switches recognition to Canadian French (Twilio's phone_call model is English only, so French uses the default model).
// again: lines to say if an order call goes quiet, so a person never sits in dead air. The action says which line it was
// (order or still), so the history knows what they were answering.
// opening: the first line of an order call. It can't be talked over, since people say hello just as it starts, and it
// takes an answer a second sooner.
export async function listen(env: Env, origin: string, action: string, prompt: string, inbound: boolean, fr = false, again: string[] = [], opening = false) {
  const retry = again.length ? `${action}&amp;again=${opening ? "order" : "still"}` : action;
  // Outbound calls sit on hold, so silence loops back to /voice/gather instead of hanging up.
  if (!inbound)
    return [prompt, ...again].map((line, i) => gather(i ? retry : action, line, { fr, pause: opening ? 1 : 2, wait: opening ? 6 : 8, barge: i > 0 || !opening })).join("") + `<Redirect>${retry}</Redirect>`;
  const [still, bye] = await Promise.all([
    speak(env, origin, fr ? "Êtes-vous toujours là?" : "Are you still there?"),
    speak(env, origin, fr ? "D'accord, je vais dire à Joshua que vous avez appelé. Au revoir." : "Okay, I'll let Joshua know you called. Goodbye."),
  ]);
  return gather(action, prompt, { fr, wait: 7 }) + gather(action, still, { fr, wait: 5 }) + bye;
}

// Her goodbye. If they haven't said theirs, she stays a few seconds in case there's one more thing, then hangs up.
export const partWays = (action: string, goodbye: string, done: boolean, fr = false) =>
  done ? goodbye + "<Hangup/>" : gather(action, goodbye, { fr, wait: 4 }) + "<Hangup/>";

function twiml(inner: string) {
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`, {
    headers: { "content-type": "text/xml" },
  });
}

// A call is over, whether Twilio ran it or ElevenLabs: summary text, transcript link, caller memory and the live feed.
async function callEnded(env: Env, ctx: ExecutionContext, host: string, params: Record<string, string>, outbound: boolean, history: { role: "user" | "assistant"; content: string }[]) {
  const show = (ev: Omit<LiveEvent, "sid">) => ctx.waitUntil(feed(env, { sid: params.CallSid, ...ev }));
  show({ end: params.CallStatus || "completed" });
  let said = history.filter((m) => m.role === "user").map((m) => m.content).join(" / ");
  const raw = said;
  // Outbound: report against the goal from the whole dialogue. Inbound: long calls become one line.
  const goal = outbound && ((await env.CONVOS.get(`goal:${params.CallSid}`)) ?? (await env.CONVOS.get(`goal0:${params.CallSid}`)));
  const silent = goal ? (await env.CONVOS.get(`vm:${params.CallSid}`)) ?? (history.length ? noReplySummary(history) : null) : null;
  if (silent) said = silent;
  else if (goal && history.length) {
    const lines = cleanTranscript(history);
    const dialogue = lines.map((m) => `${m.who === "millie" ? "Millie" : "Them"}: ${m.text}`).join("\n");
    const order = !isApprovedOrder(goal)
      ? ""
      : declinedOrder(lines.filter((l) => l.who === "millie").map((l) => l.text))
        ? "This was an order and Millie did not place it. Start with: Not ordered. Then say why, with any price they gave. "
        : "This was an order. Say it is ordered only if, after hearing it, they said yes or okay to it or gave a ready time or a price, and nothing after that undid it. " +
          "If they refused, wanted to change it, or only said to hold on or let them check, say it was not ordered. If no total was said, tell Joshua the total is unknown. ";
    try {
      // The goal is left out on purpose: its facts leaked into summaries as things the store said.
      said = await askClaude(
        env,
        "Joshua's assistant Millie made this phone call. Text Joshua the result in under 100 characters, the way a friend would: " +
          "what they said or agreed to, with any price, time or date, and what he still has to do if anything. No intro, no retelling of the call. Always in English. No dashes. " +
          "Report only what Them actually said in the dialogue. Never take a total, time or confirmation from the goal or from Millie's own lines. " +
          order +
          "If there was something to agree on and they never clearly did, end with: Not confirmed.",
        [{ role: "user", content: dialogue }]
      );
    } catch (e) {
      console.log("outbound summary failed:", String(e));
    }
  } else if (said.length > 90 || (await env.CONVOS.get(`lang:${params.CallSid}`)) === "fr") {
    try {
      said = await askClaude(
        env,
        "Text Joshua what this caller wants, the way a friend would, in under 90 characters. No intro like they called to. Keep names, numbers and times. Always in English. No preamble, no dashes.",
        [{ role: "user", content: said }]
      );
    } catch (e) {
      console.log("summary failed:", String(e));
    }
  }
  const mine = !outbound && params.From === env.OWNER_PHONE; // his own call: he was there, so no note and no summary text
  if (!outbound && !mine && params.From && history.length) ctx.waitUntil(note(env, params.From, history));
  const meta = { kind: outbound ? "Call to" : "Call from", who: outbound ? params.To : params.From, at: Date.now(), line: said.slice(0, 140), hush: !!(await env.CONVOS.get(`brief:${params.CallSid}`)) };
  await env.CONVOS.delete(`brief:${params.CallSid}`);
  if (history.length) await env.CONVOS.put(`t:${params.CallSid}`, JSON.stringify(history), { expirationTtl: 86400 * 7, metadata: meta });
  if (said !== raw) show({ summary: said }); // short calls have no summary, the words are right there
  // A short link to the transcript, for a text. Half the signature finds the call, and it lasts as long as the transcript.
  let link = "";
  if (history.length) {
    const code = (await transcriptSig(env.TRIGGER_SECRET, params.CallSid)).slice(0, 12);
    await env.CONVOS.put(`s:${code}`, params.CallSid, { expirationTtl: 86400 * 7 });
    link = ` ${host}/t/${code}`;
  }
  const test = params.From === params.To; // Millie ringing her own number to test herself isn't news
  const name = nameFor(env, outbound ? params.To : params.From);
  if (!mine && !test) await notify(env, said ? `${outbound ? "To " : ""}${name}: ${said}${link}` : `Missed call, ${name}`);
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);

    // Voice an order's lines while the phone rings, so there is no gap when they pick up.
    const warm = async (goal: string) => {
      const order = orderLines(goal);
      if (order.length) await Promise.all([...order, STILL_THERE].map((l) => speak(env, url.origin, l)));
    };

    if (req.method === "POST" && url.pathname === "/call/start") {
      const copy = req.clone();
      const res = await startOutboundCall(req, env);
      if (res.ok) ctx.waitUntil(copy.json<{ goal: string }>().then(({ goal }) => warm(goal)).catch((e) => console.log("warm failed:", String(e))));
      return res;
    }
    // Claude or a script starts a brief call to Joshua's own phone. Only ever OWNER_PHONE, so a leaked secret can't send case data anywhere else.
    if (req.method === "POST" && url.pathname === "/brief/me") {
      if (!env.BRIEF_TRIGGER || req.headers.get("authorization") !== `Bearer ${env.BRIEF_TRIGGER}`) return new Response("unauthorized", { status: 401 });
      const b = await req.json<{ slot?: number; goal?: string }>().catch(() => ({}) as { slot?: number; goal?: string });
      const slot = Number.isInteger(b.slot) && b.slot! >= 0 && b.slot! < 4 ? b.slot! : 0;
      return new Response(await placeBrief(env, url.origin, { slot, lawyer: "me", goal: b.goal || "tell him about the case and answer his questions" }));
    }
    if (req.method === "POST" && url.pathname === "/sms/start") {
      return sendOutboundSms(req, env);
    }
    if (req.method === "POST" && url.pathname.startsWith("/agent/")) return agentTool(req, env);
    if (url.pathname.startsWith("/audio/")) {
      const mp3 = await env.CONVOS.get(`audio:${url.pathname.slice(7)}`, "arrayBuffer");
      return mp3 ? new Response(mp3, { headers: { "content-type": "audio/mpeg" } }) : new Response("not found", { status: 404 });
    }

    // Private inbox: every call and text thread from the last week. Joshua texts "inbox" for the link.
    if (url.pathname === `/inbox.${await transcriptSig(env.TRIGGER_SECRET, "inbox")}`) {
      const { keys } = await env.CONVOS.list<{ kind: string; who: string; at: number; line: string }>({ prefix: "t:" });
      const items = await Promise.all(
        keys.filter((k) => k.metadata).map(async (k) => ({ ...k.metadata!, href: await transcriptUrl(env, url.origin, k.name.slice(2)) }))
      );
      return new Response(renderInbox(items), { headers: { "content-type": "text/html; charset=utf-8" } });
    }

    // Private transcript: live while the call runs (refreshes itself), kept 7 days after it ends.
    if (url.pathname.startsWith("/t/")) {
      let [sid, sig] = url.pathname.slice(3).split(".");
      if (/^[0-9a-f]{12}$/.test(sid) && !sig) {
        sid = (await env.CONVOS.get(`s:${sid}`)) ?? "";
        sig = await transcriptSig(env.TRIGGER_SECRET, sid);
      }
      if (!sid || sig !== (await transcriptSig(env.TRIGGER_SECRET, sid))) return new Response("not found", { status: 404 });
      const done = await env.CONVOS.get(`t:${sid}`);
      const history = done ? JSON.parse(done) : await loadHistory(env, sid);
      return new Response(renderTranscript(history, { title: "Call transcript", live: !done }), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }

    // The Mac app listens on /live, and what Joshua types there is spoken through /live/say. See src/live.ts.
    if (url.pathname === "/live") return openFeed(req, env);
    if (req.method === "POST" && url.pathname === "/live/say") return sayNow(req, env, url.origin);

    if (req.method !== "POST") return new Response("ok");

    // ElevenLabs posts the transcript here after a call of theirs. It signs with its own secret, not Twilio's.
    if (url.pathname === "/el/postcall") {
      const body = await req.text();
      if (!env.ELEVENLABS_WEBHOOK_SECRET || !(await signedByElevenLabs(req.headers.get("elevenlabs-signature") ?? "", body, env.ELEVENLABS_WEBHOOK_SECRET)))
        return new Response("invalid signature", { status: 403 });
      const ended = parsePostCall(JSON.parse(body), env.TWILIO_PHONE_NUMBER);
      if (!ended || !(await claim(env, ended.id))) return new Response("ok"); // a repeat delivery: Joshua already has the text
      try {
        await callEnded(env, ctx, url.host, ended.call, ended.outbound, ended.history);
      } catch (e) {
        await unclaim(env, ended.id); // nothing was sent, so their next try should count
        throw e;
      }
      return new Response("ok");
    }

    const form = await req.formData();
    const params: Record<string, string> = {};
    for (const [k, v] of form.entries()) params[k] = String(v);

    if (!(await verifyTwilioSignature(req, env, req.url, params))) {
      return new Response("invalid signature", { status: 403 });
    }

    const quick = quickAnswer(env);

    // Tell the live feed, without making the caller wait for it.
    const show = (ev: Omit<LiveEvent, "sid">) => ctx.waitUntil(feed(env, { sid: params.CallSid, ...ev }));

    // Twilio posts half heard words here while someone is still talking. The live feed shows them, and Millie starts on her answer.
    if (url.pathname === "/voice/partial") {
      const said = [params.StableSpeechResult, params.UnstableSpeechResult].filter(Boolean).join(" ");
      show({ partial: said });
      const goal = url.searchParams.get("goal"), boss = !goal && params.From === env.OWNER_PHONE;
      const open = boss && [await passFor(env, params.CallSid), await deskPass(env, params.CallSid)].includes(url.searchParams.get("ok") ?? "");
      // Not while he's reading out a code: digits never go near the AI.
      if (open || !boss || !url.searchParams.get("code"))
        ctx.waitUntil(headStart(env, { origin: url.origin, sid: params.CallSid, from: params.From, to: params.To, goal, boss, open, again: goal && url.searchParams.get("again"), said }));
      return new Response(null, { status: 204 });
    }

    // A voicemail answered Millie's call. Only a real beep counts: phone menus and hold music sound like machines too, and
    // she's meant to work through those. An order is never left on a machine, so she just hangs up.
    if (url.pathname === "/voice/machine") {
      const goal = params.AnsweredBy === "machine_end_beep" && (await env.CONVOS.get(`goal0:${params.CallSid}`));
      if (!goal) return new Response("ok");
      const order = isApprovedOrder(goal);
      await env.CONVOS.put(`vm:${params.CallSid}`, order ? "Voicemail, so nothing was ordered." : "Got their voicemail, left a message to call back.", { expirationTtl: 3600 });
      show({ note: "Voicemail", took: true });
      const r = await steer(env, params.CallSid, order ? { Status: "completed" } : { Url: `${url.origin}/voice/say?text=${encodeURIComponent(VOICEMAIL)}&goal=${encodeURIComponent(goal)}`, Method: "POST" });
      if (!r.ok) console.log("voicemail failed:", r.status);
      return new Response("ok");
    }

    // The number is public, so cap each stranger per day: a spammer can't run up Joshua's Twilio bill.
    // ponytail: KV counter, eventually consistent, can overshoot by a few under a burst
    const limit = url.pathname === "/sms" ? 30 : url.pathname === "/voice" ? 5 : 0;
    if (limit === 5 && params.From === env.OWNER_PHONE && isSpoofed(params)) return twiml("<Reject/>");
    if (limit && params.From !== env.OWNER_PHONE) {
      // Blocked numbers and spoofed caller IDs get nothing: no reply, no ring.
      if ((await isBlocked(env.CONVOS, params.From)) || (limit === 5 && isSpoofed(params))) return twiml(limit === 30 ? "" : "<Reject/>");
      const key = `rate:${params.From}:${new Date().toISOString().slice(0, 10)}`;
      const count = Number((await env.CONVOS.get(key)) ?? 0) + 1;
      await env.CONVOS.put(key, String(count), { expirationTtl: 86400 });
      if (count > limit) return twiml(url.pathname === "/sms" ? "" : "<Reject/>");
    }

    if (url.pathname === "/sms" || url.pathname === "/voice") ctx.waitUntil(refreshCalendar(env));
    if (url.pathname === "/sms") {
      const from = params.From;
      const body = params.Body ?? "";
      // Forward first, so the message reaches Joshua even when the AI is down.
      if (from !== env.OWNER_PHONE) {
        await notify(env, `${nameFor(env, from)}: ${body}`);
        ctx.waitUntil(env.CONVOS.put("last", from, { expirationTtl: 86400 * 7 }));
        ctx.waitUntil(recordAnswer(env, from, body));
      }
      if (from !== env.OWNER_PHONE && isForget(body)) return twiml(`<Message>${xmlEscape(await forget(env.CONVOS, from))}</Message>`);
      if (from === env.OWNER_PHONE && /^inbox\W*$/i.test(body.trim()))
        return twiml(`<Message>${url.origin}/inbox.${await transcriptSig(env.TRIGGER_SECRET, "inbox")}</Message>`);
      const quiet = from === env.OWNER_PHONE && body.trim().match(/^quiet\s+(on|off)\W*$/i);
      if (quiet) return twiml((await setQuiet(env, quiet[1].toLowerCase() === "on")).map((t) => `<Message>${xmlEscape(t)}</Message>`).join(""));
      const call = from === env.OWNER_PHONE && parseCallCommand(body);
      if (call) {
        const { data } = await dial(env, url.origin, call.number, call.goal);
        if (data.sid) ctx.waitUntil(warm(call.goal).catch((e) => console.log("warm failed:", String(e))));
        return twiml(`<Message>${xmlEscape(data.sid ? `Calling ${call.number} now. Read along: ${data.live}` : `Couldn't place the call: ${data.message ?? "unknown error"}`)}</Message>`);
      }
      // Case briefs: the code goes to OWNER_PHONE itself, so a spoofed sender never sees it. See src/cases.ts.
      const br = from === env.OWNER_PHONE && parseBriefCommand(body);
      if (br) {
        const code = await startBrief(env.CONVOS, br);
        await sendSms(env, env.OWNER_PHONE, `Secretary code ${code}. Text it back within 10 minutes to let Millie call with your case brief. Didn't ask? Ignore this.`);
        return twiml("");
      }
      const go = from === env.OWNER_PHONE && parseGo(body);
      if (go) return twiml(`<Message>${xmlEscape(await goTask(env, go))}</Message>`);
      const code = from === env.OWNER_PHONE && isCode(body);
      if (code) return twiml(`<Message>${xmlEscape(await briefCall(env, url.origin, code))}</Message>`);
      const cmd = from === env.OWNER_PHONE && parseOwnerCommand(body);
      if (cmd) return twiml(`<Message>${xmlEscape(await applyOwnerCommand(env.CONVOS, cmd))}</Message>`);
      const pc = from === env.OWNER_PHONE && (await ownerPlanCommand(env, body));
      if (pc) return twiml(`<Message>${xmlEscape(pc)}</Message>`);
      const history = await loadHistory(env, from);
      history.push({ role: "user", content: body });
      let reply: string;
      try {
        reply = await askClaude(env, await inboundPrompt(env, false, from), history);
      } catch (e) {
        console.log("sms reply failed:", String(e));
        // The text was already forwarded to Joshua above, so this is true even with every AI down.
        return twiml(`<Message>Thanks, I passed your message to Joshua.</Message>`);
      }
      if (from === env.OWNER_PHONE) reply = await runOwnerTags(reply, env.CONVOS, quick, env.TICKETMASTER_API_KEY);
      const cb = takeCallback(reply);
      reply = cb.reply;
      if (cb.callback) await notify(env, `Call back ${nameFor(env, from)} ${cb.callback.when}, ${cb.callback.why}`);
      history.push({ role: "assistant", content: reply });
      await saveHistory(env, from, history);
      if (from !== env.OWNER_PHONE) {
        ctx.waitUntil(note(env, from, history));
        const meta = { kind: "Text from", who: from, at: Date.now(), line: body.slice(0, 140) };
        ctx.waitUntil(env.CONVOS.put(`t:sms${from}`, JSON.stringify(history), { expirationTtl: 86400 * 7, metadata: meta }));
      }
      return twiml(`<Message>${xmlEscape(reply)}</Message>`);
    }

    if (url.pathname === "/voice" && params.From === env.OWNER_PHONE) {
      const hey = "Hi Joshua, it's Millie. What do you need?";
      show({ start: { dir: "in", who: params.From }, reply: hey });
      const open = attested(params) ? `?ok=${await passFor(env, params.CallSid)}` : "";
      return twiml(await listen(env, url.origin, `/voice/gather${open}`, await speak(env, url.origin, hey), true));
    }

    // What Joshua typed in the app, said word for word. Then the call carries on as before.
    if (url.pathname === "/voice/say") {
      const text = url.searchParams.get("text") ?? "", goal = url.searchParams.get("goal");
      const [history, call] = await Promise.all([loadHistory(env, params.CallSid), liveCall(env, params.CallSid)]);
      // Their last words may still have been waiting on a reply, so they aren't in the history yet.
      const last = call?.lines.filter((l) => l.who !== "note").at(-1);
      if (last?.who === "them" && history.at(-1)?.content !== last.text) history.push({ role: "user", content: last.text });
      history.push({ role: "assistant", content: text });
      show({ reply: text });
      await saveHistory(env, params.CallSid, history);
      if (isGoodbye(text)) return twiml((await speak(env, url.origin, text)) + "<Hangup/>");
      const fr = !goal && (await env.CONVOS.get(`lang:${params.CallSid}`)) === "fr";
      const order = !!goal && isApprovedOrder(goal);
      const [voiced, still] = await Promise.all([speak(env, url.origin, text), order ? speak(env, url.origin, STILL_THERE) : ""]);
      return twiml(await listen(env, url.origin, goal ? `/voice/gather?goal=${encodeURIComponent(goal)}` : "/voice/gather", voiced, !goal, fr, order ? [still] : []));
    }

    if (url.pathname === "/voice") {
      const greeting = "Hi, you've reached Joshua's line. I'm Millie, his AI assistant. How can I help? Pour le français, appuyez sur 9.";
      show({ start: { dir: "in", who: params.From }, reply: greeting });
      return twiml(await listen(env, url.origin, "/voice/gather", await speak(env, url.origin, greeting), true));
    }

    if (url.pathname === "/voice/outbound") {
      const goal = url.searchParams.get("goal") ?? "";
      // Joshua's own brief call: Millie opens and leads, he can cut in any time.
      const own = params.To === env.OWNER_PHONE;
      const order = orderLines(goal);
      let hello = order.length
        ? order[0]
        : "Hi, this is Millie, Joshua's assistant, calling.";
      const ownBrief = own && (await env.CONVOS.get(`brief:${params.CallSid}`));
      if (ownBrief) {
        // Open straight into the case: the first thing he hears is the most important update.
        const first = "Start now: in two short sentences, greet Joshua by name and give the single most important current item from the brief.";
        hello = await askClaude(env, ownerBriefPrompt(goal, (JSON.parse(ownBrief) as LiveBrief).text, await remembered(env.CONVOS)), [{ role: "user", content: first }]).catch(() => "Hi Joshua, it's Millie with your case brief. Ask me anything about it.");
        await saveHistory(env, params.CallSid, [{ role: "user", content: first }, { role: "assistant", content: hello }]);
      }
      // Her opening goes in the history, so she knows the order is already said. If nobody speaks, she says it twice more.
      if (order.length && !ownBrief) await saveHistory(env, params.CallSid, [{ role: "user", content: PICKED_UP }, { role: "assistant", content: hello }]);
      show({ answered: true, reply: hello });
      const opening = order.length > 0 && !ownBrief;
      const [first, retry] = await Promise.all([speak(env, url.origin, hello), opening ? speak(env, url.origin, order[1]) : ""]);
      return twiml(await listen(env, url.origin, `/voice/gather?goal=${encodeURIComponent(goal)}`, first, false, false, opening ? [retry, retry] : [], opening));
    }

    if (url.pathname === "/voice/gather") {
      const callSid = params.CallSid;
      const more = url.searchParams.get("more") === "1"; // she just said "one moment" and is back for the answer
      let said = more ? "(still thinking)" : params.SpeechResult ?? "";
      const goal = url.searchParams.get("goal");
      let action = goal ? `/voice/gather?goal=${encodeURIComponent(goal)}` : "/voice/gather";
      // Joshua on his own line. ok: this call is proven to be him. code: how many codes he has tried, plus one.
      const boss = !goal && params.From === env.OWNER_PHONE;
      // desk: he read back a code on this call, which is what using his Mac takes. A vouched for number alone only opens the rest.
      let desk = boss && url.searchParams.get("ok") === (await deskPass(env, callSid));
      let open = desk || (boss && url.searchParams.get("ok") === (await passFor(env, callSid)));
      let tries = boss ? Number(url.searchParams.get("code") ?? 0) : 0;
      if (open) action += `?ok=${url.searchParams.get("ok")}`;
      else if (tries && more) action += `?code=${tries}`;
      else if (tries) {
        const digits = tries > TRIES ? "" : params.Digits || spokenDigits(said); // out of tries: a number is just a number again
        if (digits && digits === (await codeFor(env, callSid))) {
          open = desk = true;
          said = "(He read back the right code. Now do what he asked before that.)";
          action += `?ok=${await deskPass(env, callSid)}`;
        } else {
          if (digits.length >= 4) tries++;
          action += `?code=${tries}`;
          if (digits.length >= 4) {
            const no = tries <= TRIES ? "That's not the code. Try it once more." : "That's not it either, so I'll keep that part locked on this call. Anything else?";
            show({ said: "(a code)", reply: no });
            return twiml((await listen(env, url.origin, action, await speak(env, url.origin, no), true)).replaceAll('numDigits="1"', tries <= TRIES ? 'numDigits="6"' : 'numDigits="1"'));
          }
        }
      }
      const again = goal ? url.searchParams.get("again") : null; // they are answering a repeated line, not the one before it
      // ponytail: hold loop is bounded by the call's TimeLimit, not a counter
      const next = again && !said ? `${action}&amp;again=${again === "order" ? "order" : "still"}` : action;
      const hold = `<Gather input="speech" action="${next}" speechTimeout="2" speechModel="phone_call" timeout="30" bargeIn="false" partialResultCallback="${heardBy(next)}"></Gather><Redirect>${next}</Redirect>`;
      if (!said && goal) return twiml(hold);
      // Inbound callers can switch to French by saying "français"; the choice lasts the call.
      const fr = !goal && (await env.CONVOS.get(`lang:${callSid}`)) === "fr";
      if (!goal && !fr && !boss && (/\bfran[cç]ais\b/i.test(said) || params.Digits === "9")) {
        await env.CONVOS.put(`lang:${callSid}`, "fr", { expirationTtl: 3600 });
        const bonjour = "Bonjour, ici Millie, l'assistante de Joshua. Comment puis-je vous aider?";
        show({ said: said || "Pressed 9 for French", reply: bonjour });
        return twiml(await listen(env, url.origin, action, await speak(env, url.origin, bonjour), true, true));
      }
      if (!said) {
        const what = fr ? "Pardon, je n'ai pas compris. Pouvez-vous répéter?" : "Sorry, I didn't catch that. Could you say it again?";
        show({ reply: what });
        return twiml(await listen(env, url.origin, action, await speak(env, url.origin, what), true, fr));
      }

      const began = Date.now();
      const turn = { origin: url.origin, sid: callSid, from: params.From, to: params.To, goal, boss, open, again, said };
      const got = await answer(env, turn, more ? 9000 : goal && !isApprovedOrder(goal) ? 3000 : 1500, more);
      if ("slow" in got && !more) {
        // Never dead air: say so, then come straight back for the answer.
        show({ said: open && said.startsWith("(He read") ? "(the code)" : said });
        const back = action + (action.includes("?") ? "&amp;" : "?") + (again ? `again=${again === "order" ? "order" : "still"}&amp;` : "") + "more=1";
        return twiml((await speak(env, url.origin, fr ? "Un instant." : "One moment.")) + `<Redirect>${back}</Redirect>`);
      }
      const sorry = async () => {
        const line = "Sorry, I'm having trouble right now. I'll let Joshua know you called. Goodbye.";
        show({ reply: line });
        return twiml((await speak(env, url.origin, line)) + "<Hangup/>");
      };
      if ("slow" in got || "lost" in got) return sorry();
      const { history, asked, brief, toOwner, voiced: made } = got;
      let reply = got.reply;
      said = history.at(-1)!.content;
      if (!more) show({ asked, said: open && said.startsWith("(He read") ? "(the code)" : said });
      // ponytail: hard cap so a stuck call (an IVR loop, two bots) can't run up the Twilio bill forever
      if (history.length > (goal ? 160 : 40)) {
        await saveHistory(env, callSid, history);
        const wrap = "I need to wrap up here. I'll pass all of this to Joshua. Goodbye.";
        show({ reply: wrap });
        return twiml((await speak(env, url.origin, wrap)) + "<Hangup/>");
      }
      if (!reply) return sorry();
      if (boss && wantsMac(reply)) {
        const ask = macAsk(reply, history.filter((m) => m.role === "user").map((m) => m.content));
        if (!desk) reply = "[UNLOCK]";
        else if (!ask) reply = "Sorry, what should I do on the Mac?";
        else {
          reply = await timed("mac", useMac(env, ask));
          show({ note: `On the Mac: ${[ask.action, ask.what].filter(Boolean).join(" ")}` });
        }
      }
      if (boss && wantsTask(reply)) {
        const ask = hisAsk(history);
        reply = !desk ? "[UNLOCK]" : ask ? await timed("task", startTask(env, ask)) : "What should Claude do?";
        if (desk && ask) show({ note: "Asked Claude for a plan" });
      }
      if (boss && reply !== "[UNLOCK]" && savesSomething(reply)) reply = await runOwnerTags(reply, env.CONVOS, quick, env.TICKETMASTER_API_KEY);
      // Joshua cut in from the app while this was being written: Twilio has moved on, so it was never said.
      if (((await timed("live check", liveCall(env, callSid)))?.took ?? 0) > began) return twiml("");
      if (reply === "[UNLOCK]") {
        const first = !tries;
        if (first) await sendSms(env, env.OWNER_PHONE, `Secretary code ${await codeFor(env, callSid)}. Read it to Millie on the call you're on. Not on a call? Someone is using your number, so ignore this.`);
        const line = tries > TRIES ? "That part stays locked on this call. Text me instead and I'll answer there." : first ? "I just texted you a code. Read it to me, or key it in." : "Read me the code I texted you, or key it in.";
        history.push({ role: "assistant", content: line });
        show({ reply: line });
        await saveHistory(env, callSid, history);
        return twiml((await listen(env, url.origin, `/voice/gather?code=${Math.max(tries, 1)}`, await speak(env, url.origin, line), true)).replaceAll('numDigits="1"', tries > TRIES ? 'numDigits="1"' : 'numDigits="6"'));
      }
      // Brief calls: [NOTE: ...] goes to Temida's journal and into this call's brief, so Millie stops repeating what he corrected.
      if (brief) {
        // [DONE: item] ticks it off in Temida (CASE-0001) and drops it from this call's list.
        const d = takeDone(reply);
        reply = d.reply;
        const doneNotes: string[] = [];
        for (const said of d.done) {
          const hit = matchItem(brief.items ?? [], said);
          const label = hit?.label ?? said;
          if (hit) brief.items = (brief.items ?? []).filter((x) => x.i !== hit.i);
          if (hit && brief.slot === 0) ctx.waitUntil(tickItem(env, hit.i).catch((e) => console.log("tick failed:", String(e))));
          doneNotes.push(`Done, stop asking about it: ${label}`);
        }
        const n = takeNotes(reply);
        reply = n.reply;
        // Safety net: "he has the discharge records" as a plain note still ticks the item it clearly names.
        for (const note of n.notes) {
          const hit = noteSettles(note) ? matchItem(brief.items ?? [], note) : null;
          if (!hit) continue;
          brief.items = (brief.items ?? []).filter((x) => x.i !== hit.i);
          if (brief.slot === 0) ctx.waitUntil(tickItem(env, hit.i).catch((e) => console.log("tick failed:", String(e))));
        }
        n.notes.push(...doneNotes);
        if (n.notes.length) {
          brief.text = withNotes(brief.text, n.notes);
          await env.CONVOS.put(`brief:${callSid}`, JSON.stringify(brief), { expirationTtl: 3600 });
          ctx.waitUntil(Promise.all(n.notes.map((x) => saveNote(env, brief.slot, x))).catch((e) => console.log("note save failed:", String(e))));
        }
        if (toOwner)
          reply = await runTags(reply, env.CONVOS, quick);
      }
      // Urgent: ring Joshua's cell from the Secretary number, with a heads-up text first so he knows why.
      // Quiet hours: an urgent inbound caller gets a message taken instead of a ring.
      if (boss) reply = reply.replace("[TRANSFER]", "").trim();
      if (!goal && reply.includes("[TRANSFER]") && (await env.CONVOS.get("quiet"))) {
        const line = "Joshua isn't taking calls right now, but I've saved your message and he'll see it as soon as he's back. Goodbye.";
        history.push({ role: "assistant", content: line });
        show({ reply: line });
        await saveHistory(env, callSid, history);
        return twiml((await speak(env, url.origin, line)) + "<Hangup/>");
      }
      if (reply.includes("[TRANSFER]")) {
        const line = reply.replace("[TRANSFER]", "").trim() || "One moment, I'll try to connect you to Joshua.";
        history.push({ role: "assistant", content: line });
        show({ reply: line, note: "Ringing Joshua" });
        await saveHistory(env, callSid, history);
        await sendSms(env, env.OWNER_PHONE, goal ? `Call to ${params.To} needs you to verify. Pick up, verify, then hang up and Millie takes over again: ${said}` : `Urgent call from ${params.From}, ringing you now: ${said}`);
        const back = goal ? `/voice/transferred?goal=${encodeURIComponent(url.searchParams.get("goal") ?? "")}` : "/voice/transferred";
        return twiml(
          (await speak(env, url.origin, line)) +
            `<Dial timeout="20" callerId="${env.TWILIO_PHONE_NUMBER}" action="${back}">${env.OWNER_PHONE}</Dial>`
        );
      }
      const cb = !goal ? takeCallback(reply) : { reply, callback: null };
      reply = goal ? spokenCap(cb.reply) : cb.reply;
      if (cb.callback) await notify(env, `Call back ${nameFor(env, params.From)} ${cb.callback.when}, ${cb.callback.why}`);
      history.push({ role: "assistant", content: reply });
      show({ reply });
      const say = async (text: string) => (made?.text === text ? made.xml : speak(env, url.origin, text, true));
      const saved = timed("history save", saveHistory(env, callSid, history)); // waited for below, while the voice is made

      if (goal && reply.includes("[WAIT]")) return await saved, twiml(hold);
      const press = goal && reply.match(/\[PRESS ([0-9*#]+)\]/);
      if (press) return await saved, twiml(`<Play digits="${press[1]}"></Play>` + hold);
      if (isGoodbye(reply)) {
        const twice = isGoodbye(history.filter((m) => m.role === "assistant").at(-2)?.content ?? "");
        return await saved, twiml(partWays(action, await say(reply), twice || isBye(said), fr));
      }
      const order = !!goal && !brief && isApprovedOrder(goal);
      const [voiced, still] = await Promise.all([say(reply), order ? speak(env, url.origin, STILL_THERE) : "", saved]);
      return twiml(await listen(env, url.origin, action, voiced, !goal, fr, order ? [still] : []));
    }

    // After the transfer. Outbound: Joshua verified and hung up (or didn't answer), so Millie picks the call back up.
    // Inbound: done if Joshua picked up, otherwise reassure the caller and hang up.
    if (url.pathname === "/voice/transferred") {
      const goal = url.searchParams.get("goal");
      if (goal) {
        const joined = params.DialCallStatus === "completed";
        const line = joined ? "Thanks, I'm back. Now that he's verified, what can you offer on his account?" : "Joshua couldn't pick up, so let's continue with the general numbers.";
        const history = await loadHistory(env, params.CallSid);
        history.push({ role: "assistant", content: (joined ? "(Joshua joined, verified, and left. Do not transfer again.) " : "(Joshua did not answer. Do not transfer again.) ") + line });
        show({ asked: line });
        await saveHistory(env, params.CallSid, history);
        return twiml(await listen(env, url.origin, `/voice/gather?goal=${encodeURIComponent(goal)}`, await speak(env, url.origin, line), false));
      }
      if (params.DialCallStatus === "completed") return twiml("<Hangup/>");
      const sorry = "Joshua couldn't pick up, but he has your message and will get back to you as soon as he can. Goodbye.";
      show({ reply: sorry });
      return twiml((await speak(env, url.origin, sorry)) + "<Hangup/>");
    }

    // Twilio calls this when any call ends, hang-ups included, so every call reaches Joshua.
    if (url.pathname === "/voice/status") {
      // A call handed to ElevenLabs (marked el:<CallSid>) is reported by /el/postcall. There is no history here, so this
      // would text a false "Missed call". Without the secret that webhook is refused, so report it here after all.
      if (env.ELEVENLABS_WEBHOOK_SECRET && (await env.CONVOS.get(`el:${params.CallSid}`))) return new Response("ok");
      const history = await loadHistory(env, params.CallSid);
      await callEnded(env, ctx, url.host, params, !!params.Direction?.startsWith("outbound"), history);
      return new Response("ok");
    }

    return new Response("not found", { status: 404 });
  },
};
