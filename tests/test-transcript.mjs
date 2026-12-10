// node --test tests/ Node strips the TypeScript types, so this runs the real module.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { transcriptSig, cleanTranscript, renderTranscript } from "../src/transcript.ts";

test("transcript sig is 16 hex chars, stable per call", async () => {
  const sig = await transcriptSig("secret", "CA123");
  assert.match(sig, /^[0-9a-f]{16}$/);
  assert.equal(sig, await transcriptSig("secret", "CA123"));
  assert.notEqual(sig, await transcriptSig("secret", "CA456"));
  assert.equal(sig, createHmac("sha256", "secret").update("CA123").digest("hex").slice(0, 16));
});

test("cleanTranscript drops control tokens and the leading note", () => {
  const out = cleanTranscript([
    { role: "user", content: "Hi, is Joshua there?" },
    { role: "assistant", content: "[WAIT]" },
    { role: "assistant", content: "Let me check. [PRESS 7782014533]" },
    { role: "assistant", content: "[TRANSFER]" },
    { role: "assistant", content: "(Joshua joined, verified, and left. Do not transfer again.) Thanks, I'm back." },
  ]);
  assert.deepEqual(out, [
    { who: "them", text: "Hi, is Joshua there?" },
    { who: "millie", text: "Let me check." },
    { who: "millie", text: "Thanks, I'm back." },
  ]);
});

test("renderTranscript escapes text and refreshes only when live", () => {
  const history = [{ role: "user", content: "<script>alert('x')</script>" }];
  const page = renderTranscript(history, { title: "Call & more", live: false });
  assert.ok(!page.includes("<script>"));
  assert.match(page, /&lt;script&gt;alert\(&#39;x&#39;\)&lt;\/script&gt;/);
  assert.match(page, /<title>Call &amp; more<\/title>/);
  assert.ok(!page.includes('http-equiv="refresh"'));
  const live = renderTranscript(history, { title: "t", live: true });
  assert.ok(live.includes('<meta http-equiv="refresh" content="5">'));
  assert.ok(live.includes("Live, refreshes every 5 seconds"));
});

test("renderInbox lists newest first and escapes", async () => {
  const { renderInbox } = await import("../src/transcript.ts");
  const html = renderInbox([
    { href: "/t/a.1", who: "+16045550001", kind: "Call from", at: 1000, line: "old" },
    { href: "/t/b.2", who: "+16045550002", kind: "Text from", at: 2000, line: "<b>new</b>" },
  ]);
  assert.ok(html.indexOf("&lt;b&gt;new") < html.indexOf("old"));
  assert.match(renderInbox([]), /Nothing in the last week/);
});

test("no-reply calls get a fixed summary, real replies go to the AI", async () => {
  const { noReplySummary } = await import("../src/transcript.ts");
  const hold = [{ role: "user", content: "Please hold while I try to connect you." }, { role: "assistant", content: "[WAIT]" }];
  assert.match(noReplySummary(hold), /No one answered/);
  const cut = [...hold, { role: "user", content: "How can I help you?" }, { role: "assistant", content: "I'd like to add to order 868894782." }];
  assert.match(noReplySummary(cut), /ended before they answered/);
  assert.equal(noReplySummary([...cut, { role: "user", content: "Sorry, it already left the store." }]), null);
});
