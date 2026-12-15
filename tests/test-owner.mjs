import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import worker from "../src/index.ts";
import { codeFor, spokenDigits, ownerCallPrompt, runOwnerTags } from "../src/owner.ts";

const OWNER = "+16045550100";
// A whole fake Worker: KV in a Map, the AI answers from a script, texts are collected, the live feed is one real LiveFeed.
async function rig(replies) {
  const { applyEvent } = await import("../src/live.ts");
  const kv = new Map(), texts = [], systems = [], calls = new Map(), redirects = [];
  const env = {
    TWILIO_AUTH_TOKEN: "t", TWILIO_ACCOUNT_SID: "AC1", TRIGGER_SECRET: "main", OWNER_PHONE: OWNER, TWILIO_PHONE_NUMBER: "+16045550111", ELEVENLABS_VOICE: "v",
    CONVOS: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => void kv.set(k, v), delete: async (k) => void kv.delete(k), list: async () => ({ keys: [{ name: "t:1", metadata: { kind: "Text from", who: "+16045550122", at: 1, line: "private thing" } }] }) },
    AI: { run: async (_, { messages }) => { systems.push(messages[0].content); const r = replies.shift(); return { response: typeof r === "function" ? await r() : r }; } },
    LIVE: { idFromName: () => 1, get: () => ({ fetch: async (u, init) => {
      if (!init) return Response.json(calls.get(new URL(u).pathname.slice(1)) ?? null);
      const ev = JSON.parse(init.body), c = applyEvent(calls.get(ev.sid), ev, Date.now());
      if (c) calls.set(ev.sid, c);
      return new Response("ok");
    } }) },
  };
  const real = globalThis.fetch;
  globalThis.fetch = async (u, init) => {
    u = String(u);
    if (u.includes("/Messages.json")) return texts.push(init.body.get("Body")), Response.json({});
    if (u.includes("/Calls/")) return redirects.push(init.body.get("Url")), Response.json({});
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
  return { env, kv, texts, systems, calls, redirects, hook, next, done: () => void (globalThis.fetch = real) };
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
  assert.deepEqual(JSON.parse(r.kv.get("CA1")).slice(-2).map((m) => m.content), ["does Friday work", "Yes, Friday works."]);
  assert.ok(!r.calls.get("CA1").lines.some((l) => l.text === "never said"));
  assert.match(await r.hook("/voice/say?text=Thanks%2C%20goodbye!", them), /goodbye!<\/Say><Hangup\/>/);
});
