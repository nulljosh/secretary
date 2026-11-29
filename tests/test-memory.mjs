import { test } from "node:test";
import assert from "node:assert/strict";
import { MEMORY_TTL, isForget, recall, remember, forget } from "../src/memory.ts";

const fakeKv = () => {
  const m = new Map();
  const log = [];
  return {
    m,
    log,
    get: async (k) => m.get(k) ?? null,
    put: async (k, v, o) => {
      log.push({ k, v, o });
      m.set(k, v);
    },
    delete: async (k) => void m.delete(k),
  };
};

const number = "+16045551234";

test("isForget is true for bare forget requests", () => {
  for (const s of ["forget me", "forget", "delete my data", "erase me", "  Forget Me  ", "FORGET", "forget me!", "Erase me.", "forget me?!"]) {
    assert.equal(isForget(s), true, s);
  }
});

test("isForget is false for longer texts", () => {
  for (const s of ["don't forget to tell Josh", "forget about the invoice", "please forget me", "hello", "", "forget me later"]) {
    assert.equal(isForget(s), false, s);
  }
});

test("recall returns empty when there is no note", async () => {
  assert.equal(await recall(fakeKv(), number), "");
});

test("recall returns the note as a system prompt suffix", async () => {
  const kv = fakeKv();
  kv.m.set(`mem:${number}`, "Sam, a contractor, wants a callback about the deck.");
  assert.equal(
    await recall(kv, number),
    " What you remember about this person from earlier conversations: Sam, a contractor, wants a callback about the deck.",
  );
});

test("remember stores the trimmed note capped at 300 chars with the TTL", async () => {
  const kv = fakeKv();
  let seen = null;
  const ask = async (system, text) => {
    seen = { system, text };
    return "   " + "x".repeat(400) + "   ";
  };
  await remember(kv, ask, number, "", "Them: hi, I'm Sam\nMillie: hi Sam");
  assert.equal(kv.m.get(`mem:${number}`), "x".repeat(300));
  assert.equal(kv.log.length, 1);
  assert.deepEqual(kv.log[0].o, { expirationTtl: MEMORY_TTL });
  assert.equal(MEMORY_TTL, 86400 * 30);
  assert.match(seen.system, /300 characters/);
  assert.match(seen.system, /Never include card numbers/);
  assert.equal(seen.text, "Old note: none\n\nLatest conversation:\nThem: hi, I'm Sam\nMillie: hi Sam");
});

test("remember passes the old note into the prompt and trims the stored note", async () => {
  const kv = fakeKv();
  let seen = null;
  const ask = async (system, text) => {
    seen = text;
    return "  Sam, a contractor. Wants a callback.  \n";
  };
  await remember(kv, ask, number, "Sam, a contractor.", "Them: call me back");
  assert.equal(kv.m.get(`mem:${number}`), "Sam, a contractor. Wants a callback.");
  assert.equal(seen, "Old note: Sam, a contractor.\n\nLatest conversation:\nThem: call me back");
});

test("remember stores nothing when ask returns empty", async () => {
  const kv = fakeKv();
  await remember(kv, async () => "   ", number, "", "Them: hi");
  assert.equal(kv.log.length, 0);
  assert.equal(kv.m.has(`mem:${number}`), false);
});

test("remember swallows an ask error and stores nothing", async () => {
  const kv = fakeKv();
  const ask = async () => {
    throw new Error("model down");
  };
  await assert.doesNotReject(remember(kv, ask, number, "old", "Them: hi"));
  assert.equal(kv.log.length, 0);
  assert.equal(kv.m.get(`mem:${number}`), undefined);
});

test("forget deletes the note and returns the reply", async () => {
  const kv = fakeKv();
  kv.m.set(`mem:${number}`, "Sam, a contractor.");
  assert.equal(await forget(kv, number), "Done. I've forgotten our past conversations.");
  assert.equal(kv.m.has(`mem:${number}`), false);
  assert.equal(await recall(kv, number), "");
});
