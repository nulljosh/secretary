import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import worker from "../src/index.ts";
import { CallTurn } from "../src/turn.ts";
import { codeFor, spokenDigits, ownerCallPrompt, runOwnerTags } from "../src/owner.ts";

const OWNER = "+16045550100";
// A whole fake Worker: KV in a Map, the AI answers from a script, texts are collected, the live feed is one real LiveFeed.
async function rig(replies) {
  const { applyEvent } = await import("../src/live.ts");
  const kv = new Map(), texts = [], systems = [], asked = [], calls = new Map(), redirects = [];
  const env = {
    TWILIO_AUTH_TOKEN: "t", TWILIO_ACCOUNT_SID: "AC1", TRIGGER_SECRET: "main", OWNER_PHONE: OWNER, TWILIO_PHONE_NUMBER: "+16045550111", ELEVENLABS_VOICE: "v",
    CONVOS: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => void kv.set(k, v), delete: async (k) => void kv.delete(k), list: async () => ({ keys: [{ name: "t:1", metadata: { kind: "Text from", who: "+16045550122", at: 1, line: "private thing" } }] }) },
    AI: { run: async (_, { messages }) => { systems.push(messages[0].content); asked.push(messages.at(-1).content); const r = replies.shift(); return { response: typeof r === "function" ? await r() : r }; } },
    LIVE: { idFromName: () => 1, get: () => ({ fetch: async (u, init) => {
      if (!init) return Response.json(calls.get(new URL(u).pathname.slice(1)) ?? null);
      const ev = JSON.parse(init.body), c = applyEvent(calls.get(ev.sid), ev, Date.now());
      if (c) calls.set(ev.sid, c);
      return new Response("ok");
    } }) },
  };
  const objects = new Map();
  env.CALL = { idFromName: (n) => n, get: (n) => {
    if (!objects.has(n)) {
      const store = new Map();
      objects.set(n, new CallTurn({ storage: { get: async (k) => structuredClone(store.get(k)), put: async (k, v) => void store.set(k, v), setAlarm: async () => {}, deleteAll: async () => store.clear() } }, env));
    }
    return { fetch: (u, init) => objects.get(n).fetch(new Request(u, init)) };
  } };
  const real = globalThis.fetch;
  globalThis.fetch = async (u, init) => {
    u = String(u);
    if (u.includes("/Messages.json")) return texts.push(init.body.get("Body")), Response.json({});
    if (u.includes("/Calls/")) return redirects.push(init.body.get("Url") ?? init.body.get("Status")), Response.json({});
    if (u.includes("/api/ask")) return Response.json({ answer: "About 239,000 miles." });
    throw new Error("no network: " + u);
  };
  const hook = async (path, p) => {
    const url = "https://secretary.jaybulb.com" + path, all = { CallSid: "CA1", From: OWNER, To: "+16045550111", ...p }, jobs = [];
    const sig = createHmac("sha1", "t").update(url + Object.keys(all).sort().map((k) => k + all[k]).join("")).digest("base64");
    const r = await worker.fetch(new Request(url, { method: "POST", headers: { "x-twilio-signature": sig, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(all) }), env, { waitUntil: (j) => jobs.push(j) });
    await Promise.all(jobs);
    return r.text();
  };
  const next = (xml) => xml.match(/action="([^"]+)"/)[1];
  return { env, kv, texts, systems, asked, calls, redirects, hook, next, done: () => void (globalThis.fetch = real) };
}

test("digits are read however they're said", () => {
  assert.equal(spokenDigits("It's 12 34, five six."), "123456");
  assert.equal(spokenDigits("never mind"), "");
});

test("his number alone gets Samantha, and the private half only after the code", async (t) => {
  const r = await rig(["[ASK: how far is the moon]", "[REMEMBER: buy milk]", "It's on your list. [REMEMBER: buy milk]", "You have buy milk."]);
  t.after(r.done);
  let x = await r.hook("/voice", {});
  assert.match(x, /Hi Joshua/);
  assert.equal(r.next(x), "/voice/gather");
  x = await r.hook(r.next(x), { SpeechResult: "how far is the moon" });
  assert.match(x, /239,000 miles/);
  assert.doesNotMatch(r.systems[0], /private thing/);
  x = await r.hook(r.next(x), { SpeechResult: "add buy milk to my list" }); // locked: nothing is saved yet
  assert.match(x, /texted you a code/);
  assert.ok(!r.kv.has("remember"));
  const code = await codeFor(r.env, "CA1");
  assert.match(r.texts[0], new RegExp(code));
  x = await r.hook(r.next(x), { SpeechResult: "one one one one one one" });
  assert.match(x, /not the code/);
  assert.equal(r.systems.length, 2); // a code never reaches the AI
  x = await r.hook(r.next(x), { SpeechResult: code.split("").join(" ") });
  assert.match(x, /on your list/);
  assert.match(r.kv.get("remember"), /buy milk/);
  assert.match(r.next(x), /\?ok=/);
  assert.ok(!JSON.stringify(r.calls.get("CA1")).includes(code.split("").join(" ")));
  x = await r.hook(r.next(x), { SpeechResult: "what's on my list" });
  assert.match(r.systems.at(-1), /His list:\n- buy milk/);
  assert.match(r.systems.at(-1), /private thing/);
  assert.equal(r.texts.length, 1);
});

test("three wrong codes lock the call, and a made up pass opens nothing", async (t) => {
  const r = await rig(["[UNLOCK]", "[UNLOCK]", "Hello."]);
  t.after(r.done);
  let x = await r.hook("/voice/gather", { SpeechResult: "read my messages" });
  for (let i = 0; i < 3; i++) x = await r.hook(r.next(x), { Digits: "000000" === (await codeFor(r.env, "CA1")) ? "000001" : "000000" });
  assert.match(x, /keep that part locked/);
  x = await r.hook(r.next(x), { SpeechResult: await codeFor(r.env, "CA1") }); // right, but too late
  assert.match(x, /stays locked/);
  assert.equal(r.texts.length, 1);
  await r.hook("/voice/gather?ok=0123456789abcdef", { SpeechResult: "hi" });
  assert.doesNotMatch(r.systems.at(-1), /private thing/);
});

test("a vouched for caller ID skips the code, a faked one is turned away, a stranger is never the boss", async (t) => {
  const r = await rig(["Sure.", "Hi there."]);
  t.after(r.done);
  const x = await r.hook("/voice", { StirVerstat: "TN-Validation-Passed-A" });
  assert.match(r.next(x), /\?ok=/);
  await r.hook(r.next(x), { SpeechResult: "hi" });
  assert.match(r.systems[0], /private thing/);
  assert.match(await r.hook("/voice", { StirVerstat: "TN-Validation-Failed-C" }), /<Reject\/>/);
  await r.hook(r.next(x), { From: "+16045550199", CallSid: "CA1", SpeechResult: "hi" }); // even holding his pass
  assert.doesNotMatch(r.systems[1], /private thing|Joshua himself calling/);
});

test("DONE takes the right thing off the list", async () => {
  const kv = new Map([["remember", JSON.stringify(["2026-12-15: buy milk", "2026-12-15: call the bank"])]]);
  const store = { get: async (k) => kv.get(k) ?? null, put: async (k, v) => void kv.set(k, v) };
  assert.equal(await runOwnerTags("Done with the bank. [DONE: call the bank]", store, async () => ""), "Done with the bank.");
  assert.equal(kv.get("remember"), '["2026-12-15: buy milk"]');
  assert.match(ownerCallPrompt(false), /\[UNLOCK\]/);
});

test("typing in the app cuts in on a live call, and the reply she was writing is dropped", async (t) => {
  const { transcriptSig } = await import("../src/transcript.ts");
  let cutIn;
  const r = await rig(["Hello!", async () => { await cutIn(); return "never said"; }, "Okay."]);
  t.after(r.done);
  const post = async (body, key = null) => worker.fetch(new Request("https://secretary.jaybulb.com/live/say", { method: "POST", headers: { authorization: `Bearer ${key ?? (await transcriptSig("main", "live"))}` }, body: JSON.stringify(body) }), r.env, { waitUntil() {} });
  const them = { From: "+16045550199" };
  let x = await r.hook("/voice", them);
  x = await r.hook(r.next(x), { ...them, SpeechResult: "hi" });
  cutIn = async () => {
    assert.equal((await post({ sid: "CA1", text: "Tell him yes" }, "wrong")).status, 401);
    assert.equal((await post({ sid: "CA9", text: "x" })).status, 409);
    assert.equal((await post({ sid: "CA1", text: "" })).status, 400);
    assert.equal((await post({ sid: "CA1", text: "Yes, Friday works." })).status, 200);
  };
  await new Promise((res) => setTimeout(res, 5));
  const late = await r.hook(r.next(x), { ...them, SpeechResult: "does Friday work" });
  assert.match(late, /<Response><\/Response>/);
  const path = r.redirects[0].replace("https://secretary.jaybulb.com", "");
  x = await r.hook(path, them);
  assert.match(x, /Yes, Friday works\./);
  assert.deepEqual((await r.env.CALL.get("CA1").fetch("https://call/history").then((x) => x.json())).slice(-2).map((m) => m.content), ["does Friday work", "Yes, Friday works."]);
  assert.ok(!r.calls.get("CA1").lines.some((l) => l.text === "never said"));
  assert.match(await r.hook("/voice/say?text=Thanks%2C%20goodbye!", them), /goodbye!<\/Say><Hangup\/>/);
});

const them = { From: "+16045550199" }, pause = (ms) => new Promise((r) => setTimeout(r, ms));
const words = (r, x, said) => r.hook(x.match(/partialResultCallback="([^"]+)"/)[1].replaceAll("&amp;", "&"), { ...them, UnstableSpeechResult: said });

test("she starts on the last half heard words, so the answer is ready when Twilio asks", async (t) => {
  const r = await rig([async () => (await pause(300), "He has two main projects."), "Goodbye."]);
  t.after(r.done);
  const x = await r.hook("/voice", them);
  const early = words(r, x, "what are his"); // still talking: never reaches the AI
  await pause(50);
  await Promise.all([early, words(r, x, "what are his apps")]);
  assert.equal(r.systems.length, 1);
  const t0 = Date.now();
  const y = await r.hook(r.next(x), { ...them, SpeechResult: "What are his apps?" });
  assert.match(y, /two main projects/);
  assert.ok(Date.now() - t0 < 100);
  assert.equal(r.systems.length, 1);
  const h = await (await r.env.CALL.get("CA1").fetch("https://call/history")).json();
  assert.deepEqual(h.map((m) => m.content), ["What are his apps?", "He has two main projects."]);
});

test("a head start on the wrong words is thrown away", async (t) => {
  const r = await rig(["About his apps.", "About his games."]);
  t.after(r.done);
  const x = await r.hook("/voice", them);
  await words(r, x, "what are his apps");
  const y = await r.hook(r.next(x), { ...them, SpeechResult: "What are his apps and his games?" });
  assert.match(y, /About his games/);
  assert.doesNotMatch(y, /About his apps/);
});

test("a head start never saves anything, and never runs on a code", async (t) => {
  const r = await rig(["Added. [REMEMBER: buy milk]", "Added. [REMEMBER: buy eggs]"]);
  t.after(r.done);
  const boss = { StirVerstat: "TN-Validation-Passed-A" };
  const x = await r.hook("/voice", boss);
  const partial = x.match(/partialResultCallback="([^"]+)"/)[1];
  assert.match(partial, /\/voice\/partial\?ok=/);
  await r.hook(partial, { UnstableSpeechResult: "add buy milk" });
  assert.equal(r.systems.length, 1);
  assert.ok(!r.kv.has("remember"));
  await r.hook(r.next(x), { SpeechResult: "Add buy milk." });
  assert.match(r.kv.get("remember"), /buy milk/);
  assert.equal(r.systems.length, 1);
  await r.hook("/voice/partial?code=1", { UnstableSpeechResult: "one two three four five six" });
  assert.equal(r.systems.length, 1);
});

test("a slow answer gets a one moment, then the answer, and is not worked out again", async (t) => {
  const r = await rig([async () => (await pause(1900), "Here it is.")]);
  t.after(r.done);
  const x = await r.hook("/voice", them);
  const y = await r.hook(r.next(x), { ...them, SpeechResult: "hard question" });
  assert.match(y, /One moment\./);
  const back = y.match(/<Redirect>([^<]+)</)[1].replaceAll("&amp;", "&");
  assert.equal(back, "/voice/gather?more=1");
  assert.match(await r.hook(back, them), /Here it is\./);
  assert.equal(r.systems.length, 2); // once each: Samantha's model, and the backup that raced it
  assert.deepEqual(r.calls.get("CA1").lines.slice(1).map((l) => l.text), ["hard question", "Here it is."]);
});

test("a control word without its brackets is never spoken", async () => {
  const { bracket } = await import("../src/turn.ts");
  assert.equal(bracket("WAIT"), "[WAIT]");
  assert.equal(bracket("PRESS 2"), "[PRESS 2]");
  assert.equal(bracket("One moment. [TRANSFER]"), "One moment. [TRANSFER]");
  assert.equal(bracket("Please wait, the press 2 option"), "Please wait, the press 2 option");
});

const historyOf = async (r) => (await r.env.CALL.get("CA1").fetch("https://call/history")).json();

test("what they talked over is cut from what she thinks she said", async (t) => {
  const { cutShort } = await import("../src/turn.ts");
  const line = "I can book Friday at ten, and the address is twelve Main Street in Langley.";
  assert.equal(cutShort(line, 2900), "I can book Friday at ten…");
  assert.equal(cutShort(line, 60000), line);
  assert.equal(cutShort("[WAIT]", 100), "[WAIT]");
  assert.equal(cutShort(line, 0), "I…");
  const r = await rig([line, "Sure, Monday then.", "Bye now, goodbye."]);
  t.after(r.done);
  let x = await r.hook("/voice", them);
  assert.match(x, /bargeIn="true"/);
  x = await r.hook(r.next(x), { ...them, SpeechResult: "when can you come" });
  x = await r.hook(r.next(x), { ...them, SpeechResult: "No not Friday" }); // at once, so she was barely heard
  assert.match(x, /Monday/);
  assert.match(r.asked[1], /^No not Friday\n\n\(They talked over you, so all they heard of your last line was "I"/);
  assert.doesNotMatch(r.asked[0], /talked over you/);
  const kept = await historyOf(r);
  assert.equal(kept[1].content, "I…");
  assert.equal(kept[2].content, "No not Friday"); // the note to her is never kept
});

test("she stays after her goodbye until they say theirs, or a few seconds pass", async (t) => {
  const r = await rig(["He'll call you back. Goodbye.", "It's jaybulb dot com. Goodbye.", "Glad to help. Goodbye."]);
  t.after(r.done);
  let x = await r.hook("/voice", them);
  x = await r.hook(r.next(x), { ...them, SpeechResult: "just have him call me" });
  assert.match(x, /Goodbye\.<\/Say><\/Gather><Hangup\/>/); // still listening, then hangs up by herself
  assert.match(x, /timeout="4"/);
  const polite = await r.hook(r.next(x), { ...them, CallSid: "CA1", SpeechResult: "Okay thanks, you too." });
  assert.match(polite, /Goodbye!<\/Say><Hangup\/>/);
  assert.equal(r.systems.length, 1); // no need to think about that one
});

test("one more question after the goodbye gets an answer, and their bye ends it", async (t) => {
  const r = await rig(["He'll call you back. Goodbye.", "It's jaybulb dot com. Anything else?", "Glad to help. Goodbye."]);
  t.after(r.done);
  let x = await r.hook("/voice", them);
  x = await r.hook(r.next(x), { ...them, SpeechResult: "just have him call me" });
  x = await r.hook(r.next(x), { ...them, SpeechResult: "oh wait what's his website" });
  assert.match(x, /jaybulb dot com/);
  x = await r.hook(r.next(x), { ...them, SpeechResult: "No that's all, bye." });
  assert.match(x, /Glad to help\. Goodbye\.<\/Say><Hangup\/>/);
});

test("closing words are told from the rest", async () => {
  const { isBye, onlyPolite } = await import("../src/lines.ts");
  for (const s of ["bye", "Okay, bye bye", "no that's it", "nope, I'm good thanks", "have a good one", "Au revoir"]) assert.ok(isBye(s), s);
  for (const s of ["that's all the roofs we do", "that's it for Friday, what about Monday", "goodness", "is he good"]) assert.ok(!isBye(s), s);
  assert.ok(onlyPolite("Okay, thank you so much!"));
  assert.ok(!onlyPolite("okay how much"));
});

test("a call ends in one short text with a short link that opens", async (t) => {
  const r = await rig(["Got it. Anything else?", "Goodbye."]);
  t.after(r.done);
  let x = await r.hook("/voice", them);
  x = await r.hook(r.next(x), { ...them, SpeechResult: "tell him the part is in" });
  await r.hook("/voice/status", { ...them, CallStatus: "completed", Direction: "inbound" });
  assert.match(r.texts[0], /^604 555 0199: tell him the part is in secretary\.jaybulb\.com\/t\/[0-9a-f]{12}$/);
  const page = await worker.fetch(new Request("https://" + r.texts[0].split(" ").at(-1)), r.env, {});
  assert.match(await page.text(), /the part is in/);
  assert.equal((await worker.fetch(new Request("https://secretary.jaybulb.com/t/0123456789ab"), r.env, {})).status, 404);
  await r.hook("/voice/status", { From: "+16045550111", CallStatus: "completed", Direction: "inbound" });
  assert.equal(r.texts.length, 1); // her own test calls stay quiet
});

test("a signed ElevenLabs post-call ends in the same text and link, and an unsigned one does nothing", async (t) => {
  const r = await rig(["Caller: the part is in."]);
  t.after(r.done);
  r.env.ELEVENLABS_WEBHOOK_SECRET = "el";
  const body = JSON.stringify({ type: "post_call_transcription", data: { conversation_id: "conv_1", transcript: [{ role: "agent", message: "Hi, I'm Millie." }, { role: "user", message: "tell him the part is in" }, { role: "agent", message: null }], metadata: { phone_call: { direction: "inbound", external_number: "+16045550199", agent_number: "+16045550111", call_sid: "CA7" } } } });
  const post = async (secret, at = Math.floor(Date.now() / 1000)) => {
    const jobs = [], sig = `t=${at},v0=${createHmac("sha256", secret).update(`${at}.${body}`).digest("hex")}`;
    const res = await worker.fetch(new Request("https://secretary.jaybulb.com/el/postcall", { method: "POST", headers: { "elevenlabs-signature": sig }, body }), r.env, { waitUntil: (j) => jobs.push(j) });
    await Promise.all(jobs);
    return res.status;
  };
  assert.equal(await post("wrong"), 403);
  assert.equal(await post("el", 1000), 403); // an old one can't be replayed
  assert.equal(r.texts.length, 0);
  r.kv.set("el:CA7", "1"); // handed over to ElevenLabs, so Twilio's own status callback stays quiet
  await r.hook("/voice/status", { CallSid: "CA7", From: "+16045550199", CallStatus: "completed", Direction: "inbound" });
  assert.equal(r.texts.length, 0);
  assert.equal(await post("el"), 200);
  assert.match(r.texts[0], /^604 555 0199: tell him the part is in secretary\.jaybulb\.com\/t\/[0-9a-f]{12}$/);
  assert.match(r.kv.get("mem:+16045550199"), /the part is in/);
  assert.match(r.kv.get("t:CA7"), /Hi, I'm Millie/);
  assert.equal(await post("el"), 200); // delivered again: accepted, but no second text
  assert.equal(r.texts.length, 1);
});

test("an ElevenLabs post-call whose text failed goes out on the next delivery", async (t) => {
  const r = await rig(["Caller: the part is in.", "Caller: the part is in."]);
  t.after(r.done);
  r.env.ELEVENLABS_WEBHOOK_SECRET = "el";
  const body = JSON.stringify({ type: "post_call_transcription", data: { conversation_id: "conv_2", transcript: [{ role: "user", message: "tell him the part is in" }], metadata: { phone_call: { direction: "inbound", external_number: "+16045550199", agent_number: "+16045550111", call_sid: "CA8" } } } });
  const post = async () => {
    const jobs = [], at = Math.floor(Date.now() / 1000), sig = `t=${at},v0=${createHmac("sha256", "el").update(`${at}.${body}`).digest("hex")}`;
    try {
      return (await worker.fetch(new Request("https://secretary.jaybulb.com/el/postcall", { method: "POST", headers: { "elevenlabs-signature": sig }, body }), r.env, { waitUntil: (j) => jobs.push(j) })).status;
    } finally {
      await Promise.all(jobs);
    }
  };
  const up = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("Twilio is down"); };
  await assert.rejects(post(), /Twilio is down/);
  globalThis.fetch = up;
  assert.equal(await post(), 200);
  assert.equal(r.texts.length, 1);
});

test("she only passes on Mac actions from the list, in his own words", async () => {
  const { macAsk } = await import("../src/desk.ts");
  assert.deepEqual(macAsk("[MAC: open | email]", ["open my email"]), { action: "open", what: "email" });
  assert.deepEqual(macAsk("[MAC: web | jaybulb.com]", ["go to jaybulb dot com"]), { action: "web", what: "jaybulb.com" });
  assert.deepEqual(macAsk("[MAC: what's open]", ["what's running"]), { action: "what's open", what: "" });
  assert.deepEqual(macAsk("[MAC: volume | 30]", ["turn it to 30 please"]), { action: "volume", what: "30" });
  assert.deepEqual(macAsk("[MAC: web | sushi near me]", ["look up sushi near me", "(He read back the right code. Now do what he asked before that.)"]), { action: "web", what: "sushi near me" });
  assert.equal(macAsk("[MAC: web | evil.example]", ["read me my messages"]), null); // a stranger's text can't steer it
  assert.equal(macAsk("[MAC: run | rm]", ["run rm"]), null);
  assert.equal(macAsk("[MAC: open | ]", ["open it"]), null);
});

test("using the Mac takes a code on that very call, even from a vouched for number", async (t) => {
  const r = await rig(["[MAC: open | email]", "[MAC: open | email]", "[MAC: volume | 30]"]);
  t.after(r.done);
  const asks = [], feed = r.env.LIVE.get;
  r.env.LIVE.get = () => ({ fetch: async (u, init) => (String(u).endsWith("/do") ? (asks.push(JSON.parse(init.body)), Response.json({ text: "Mail is open." })) : feed().fetch(u, init)) });
  let x = await r.hook("/voice", { StirVerstat: "TN-Validation-Passed-A" });
  x = await r.hook(r.next(x), { SpeechResult: "Open my email" });
  assert.match(x, /texted you a code/);
  assert.equal(asks.length, 0);
  x = await r.hook(r.next(x), { Digits: await codeFor(r.env, "CA1") });
  assert.match(x, /Mail is open\./);
  assert.deepEqual(asks, [{ action: "open", what: "email" }]);
  x = await r.hook(r.next(x), { SpeechResult: "Set the volume to 30" });
  assert.equal(asks.length, 2); // once proven, the rest of the call is open
  assert.equal(r.texts.length, 1);
  assert.ok(r.calls.get("CA1").lines.some((l) => l.who === "note" && l.text === "On the Mac: open email"));
});

test("a voicemail beep gets a short message, an order hangs up, and a phone menu is left alone", async (t) => {
  const r = await rig([]);
  t.after(r.done);
  const machine = (AnsweredBy) => r.hook("/voice/machine", { AnsweredBy });
  r.kv.set("goal0:CA1", "get the phone bill under $85");
  for (const x of ["machine_end_silence", "machine_end_other", "human", "fax", "unknown"]) await machine(x);
  assert.equal(r.redirects.length, 0);
  await machine("machine_end_beep");
  const u = new URL(r.redirects[0]);
  assert.doesNotMatch(u.searchParams.get("text"), /bill|85/); // why she's calling stays off the machine
  const x = await r.hook(u.pathname + u.search, { From: "+16045550111", To: "+16045550163" });
  assert.match(x, /call or text him back/);
  assert.match(x, /<Hangup\/>/);
  await r.hook("/voice/status", { From: "+16045550111", To: "+16045550163", Direction: "outbound-api", CallStatus: "completed" });
  assert.match(r.texts.at(-1), /^To 604 555 0163: Got their voicemail/);
  r.kv.set("goal0:CA1", "APPROVED ORDER: one roll, up to $20");
  await machine("machine_end_beep");
  assert.equal(r.redirects.at(-1), "completed");
});

test("a bigger job needs the call's code to plan, and the plan's own code to start", async (t) => {
  const { tryGo, parseGo, hisAsk } = await import("../src/task.ts");
  assert.equal(parseGo("GO 123456."), "123456");
  assert.equal(parseGo("go to the store 123456"), null);
  const job = { id: "1", text: "x", state: "waiting", at: 1000, code: "123456", misses: 0 };
  assert.equal(tryGo(job, "123456", 2000).go, true);
  assert.equal(tryGo(job, "123456", 2000).keep.code, undefined); // works once
  assert.equal(tryGo(job, "123456", 1000 + 31 * 60_000).go, false);
  assert.equal(tryGo({ ...job, state: "planning" }, "123456", 2000).go, false);
  assert.equal(tryGo(undefined, "123456", 2000).go, false);
  assert.equal(tryGo(job, "000000", 2000).keep.misses, 1);
  assert.equal(tryGo({ ...job, misses: 2 }, "000000", 2000).keep, null);
  assert.equal(hisAsk([{ role: "user", content: "Have Claude fix it" }, { role: "assistant", content: "Code?" }, { role: "user", content: "(He read back the right code. Now do what he asked before that.)" }]), "Have Claude fix it");
  const r = await rig(["[TASK]", "[TASK]"]);
  t.after(r.done);
  const asks = [], feed = r.env.LIVE.get;
  r.env.LIVE.get = () => ({ fetch: async (u, init) => (String(u).endsWith("/task") ? (asks.push(JSON.parse(init.body)), Response.json({ text: "Claude is looking into it." })) : feed().fetch(u, init)) });
  let x = await r.hook("/voice", { StirVerstat: "TN-Validation-Passed-A" });
  x = await r.hook(r.next(x), { SpeechResult: "Have Claude fix the readme" });
  assert.match(x, /texted you a code/);
  assert.equal(asks.length, 0);
  x = await r.hook(r.next(x), { Digits: await codeFor(r.env, "CA1") });
  assert.match(x, /looking into it/);
  assert.deepEqual(asks, [{ text: "Have Claude fix the readme" }]); // his words, not the model's
});
