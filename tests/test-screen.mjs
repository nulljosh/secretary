import { test } from "node:test";
import assert from "node:assert/strict";
import { isSpoofed, parseOwnerCommand, isBlocked, applyOwnerCommand } from "../src/screen.ts";

const fakeKv = () => {
  const m = new Map();
  return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v), delete: async (k) => void m.delete(k) };
};

test("isSpoofed is true only for Failed", () => {
  for (const s of ["TN-Validation-Failed-A", "TN-Validation-Failed-B", "TN-Validation-Failed-C"]) assert.equal(isSpoofed({ StirVerstat: s }), true, s);
  for (const s of ["TN-Validation-Passed-A", "TN-Validation-Passed-B", "TN-Validation-Passed-C", "No-TN-Validation"]) assert.equal(isSpoofed({ StirVerstat: s }), false, s);
  assert.equal(isSpoofed({}), false);
});

test("parseOwnerCommand accepts the formats and normalizes to E.164", () => {
  assert.deepEqual(parseOwnerCommand("block +16045551234"), { action: "block", number: "+16045551234" });
  assert.deepEqual(parseOwnerCommand("Block 604-555-1234"), { action: "block", number: "+16045551234" });
  assert.deepEqual(parseOwnerCommand("  unblock (604) 555 1234  "), { action: "unblock", number: "+16045551234" });
  assert.deepEqual(parseOwnerCommand("UNBLOCK 1 604 555 1234"), { action: "unblock", number: "+16045551234" });
  assert.deepEqual(parseOwnerCommand("block +44 20 7946 0958"), { action: "block", number: "+442079460958" });
});

test("parseOwnerCommand returns null for junk and bad numbers", () => {
  for (const s of ["block me please", "hello", "block", "block 12345", "block 2045551234x9999999", "block +1234567"]) {
    assert.equal(parseOwnerCommand(s), null, s);
  }
});

test("block and unblock round trip through KV", async () => {
  const kv = fakeKv();
  const number = "+16045551234";
  assert.equal(await isBlocked(kv, number), false);
  const reply = await applyOwnerCommand(kv, { action: "block", number });
  assert.equal(reply, "Blocked +16045551234. They get no replies and calls won't ring.");
  assert.equal(kv.m.get(`block:${number}`), "1");
  assert.equal(await isBlocked(kv, number), true);
  assert.equal(await applyOwnerCommand(kv, { action: "unblock", number }), "Unblocked +16045551234.");
  assert.equal(await isBlocked(kv, number), false);
});

test("parseCallCommand reads a number and a goal", async () => {
  const { parseCallCommand } = await import("../src/screen.ts");
  assert.deepEqual(parseCallCommand("call 604-555-1234 ask about their hours"), { number: "+16045551234", goal: "ask about their hours" });
  assert.deepEqual(parseCallCommand("Call +1 (866) 558-2273 get my bill down"), { number: "+18665582273", goal: "get my bill down" });
  assert.equal(parseCallCommand("call me later"), null);
  assert.equal(parseCallCommand("can you call telus"), null);
});

test("takeCallback strips the tag and returns when and why", async () => {
  const { takeCallback } = await import("../src/screen.ts");
  assert.deepEqual(takeCallback("Got it, I'll pass that on. [CALLBACK: tomorrow after 3pm | quote for a new garage door]"), {
    reply: "Got it, I'll pass that on.",
    callback: { when: "tomorrow after 3pm", why: "quote for a new garage door" },
  });
  assert.deepEqual(takeCallback("Anything else?"), { reply: "Anything else?", callback: null });
  assert.deepEqual(takeCallback("I'll let him know, CALLBACK: 10 tomorrow | garage door. Anything else?"), { reply: "I'll let him know. Anything else?", callback: { when: "10 tomorrow", why: "garage door" } });
});

test("status sets, expires and clears", async () => {
  const { parseStatus, applyStatus } = await import("../src/screen.ts");
  assert.equal(parseStatus("Status free tonight"), "free tonight");
  assert.equal(parseStatus("statuses"), null);
  const kv = fakeKv();
  await applyStatus(kv, "free tonight");
  assert.match(kv.m.get("status"), /^free tonight \(set /);
  await applyStatus(kv, "clear");
  assert.equal(kv.m.has("status"), false);
});

test("parseReply picks an optional number", async () => {
  const { parseReply } = await import("../src/screen.ts");
  assert.deepEqual(parseReply("reply see you at 7"), { number: null, text: "see you at 7" });
  assert.deepEqual(parseReply("Reply 604-555-1234 see you at 7"), { number: "+16045551234", text: "see you at 7" });
  assert.equal(parseReply("replying soon"), null);
});

test("the owner gets his own prompt, with what came in", async () => {
  const { ownerPrompt } = await import("../src/prompts.ts");
  const p = ownerPrompt([{ kind: "Text from", who: "+16045551234", at: Date.UTC(2026, 10, 10, 20), line: "is Joshua free Friday" }], true, null);
  assert.match(p, /from Joshua himself/);
  assert.match(p, /Text from \+16045551234: is Joshua free Friday/);
  assert.match(p, /Quiet hours are on/);
  assert.match(ownerPrompt([], false, null), /last week:\nNone\.$/);
});
