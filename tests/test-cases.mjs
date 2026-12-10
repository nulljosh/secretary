import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBriefCommand, isCode, findLawyer, lawyerPhone, safeSummary, startBrief, confirmBrief, lawyersOf, newCode } from "../src/cases.ts";

const fakeKv = () => {
  const m = new Map();
  return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v), delete: async (k) => void m.delete(k) };
};

// Placeholder data only: real case content never enters this repo.
const cases = {
  TITLE: "Test brief",
  FAMILY_LAWYERS: [
    { id: "a", name: "Ann Example", sub: "Example Law", contacts: [{ href: "mailto:a@example.com", kind: "email" }, { href: "tel:604-555-0100", kind: "phone", primary: true }] },
    { id: "b", name: "Bob Sample", contacts: [{ href: "https://example.com", kind: "web" }] },
    { id: "c", name: "Annette Other", contacts: [{ href: "tel:+16045550199" }] },
  ],
  FAMILY_TIMELINE: [{ when: "2026-01-02", label: "Filed" }, { when: "2026-03-04", label: "Hearing" }],
  FAMILY_CHECKLIST: [{ i: "1", label: "Get records", done: false }, { i: "2", label: "Done thing", done: true }],
  FAMILY_FACTS: [{ text: "SECRET FACT" }],
  FAMILY_WITNESSES: [{ name: "SECRET WITNESS" }],
  FAMILY_SCENARIOS: [{ name: "SECRET SCENARIO" }],
  SCALE: { high: 999 },
  FAMILY_CALL_SCRIPT: "SECRET SCRIPT",
};

test("parseBriefCommand", () => {
  assert.deepEqual(parseBriefCommand("brief 2 ann ask if the hearing moved"), { slot: 1, lawyer: "ann", goal: "ask if the hearing moved" });
  assert.deepEqual(parseBriefCommand("Brief CASE-0004 Bob confirm receipt"), { slot: 3, lawyer: "bob", goal: "confirm receipt" });
  for (const s of ["brief 5 ann hi there", "brief ann ask", "brief 2 ann", "call 2 ann hello", "briefly 2 ann hello"]) assert.equal(parseBriefCommand(s), null, s);
});

test("isCode only takes six digits", () => {
  assert.equal(isCode(" 012345 "), "012345");
  for (const s of ["12345", "1234567", "12 3456", "code 123456"]) assert.equal(isCode(s), null, s);
  assert.match(newCode(), /^\d{6}$/);
});

test("lawyer must match exactly one name, and only tel: contacts count", () => {
  const list = lawyersOf(cases, 1);
  assert.equal(findLawyer(list, "ann"), null, "ann matches Ann and Annette");
  assert.equal(findLawyer(list, "example").name, "Ann Example");
  assert.equal(lawyerPhone(findLawyer(list, "example")), "+16045550100");
  assert.equal(lawyerPhone(findLawyer(list, "bob")), null);
  assert.equal(lawyerPhone(findLawyer(list, "annette")), "+16045550199");
  assert.deepEqual(lawyersOf(cases, 0), []);
});

test("safeSummary carries dates and open items, never facts, witnesses, scenarios, damages or scripts", () => {
  const s = safeSummary(cases, 1, cases.FAMILY_LAWYERS[0]);
  assert.match(s, /CASE-0002/);
  assert.match(s, /2026-03-04: Hearing/);
  assert.match(s, /Get records/);
  assert.doesNotMatch(s, /Done thing|SECRET|999/);
  assert.ok(s.length <= 1200);
});

test("code flow: right code once, wrong codes cancel after three", async () => {
  const kv = fakeKv();
  await startBrief(kv, { slot: 1, lawyer: "ann", goal: "g" }, "111111");
  assert.equal(await confirmBrief(kv, "222222"), "wrong");
  const ok = await confirmBrief(kv, "111111");
  assert.equal(ok.goal, "g");
  assert.equal(await confirmBrief(kv, "111111"), null, "single use");
  await startBrief(kv, { slot: 1, lawyer: "ann", goal: "g" }, "111111");
  for (let i = 0; i < 3; i++) assert.equal(await confirmBrief(kv, "000000"), "wrong");
  assert.equal(await confirmBrief(kv, "111111"), null, "cancelled after three misses");
});

test("brief me parses, and owner calls allow barge-in", async () => {
  assert.deepEqual(parseBriefCommand("brief 1 me tell me about the case"), { slot: 0, lawyer: "me", goal: "tell me about the case" });
  const { listen } = await import("../src/index.ts");
  assert.match(await listen({}, "https://x", "/g?goal=x", "<Say>Hi</Say>", false, false, true), /bargeIn="true"/);
  assert.match(await listen({}, "https://x", "/g?goal=x", "<Say>Hi</Say>", false), /bargeIn="false"/);
});

test("notes are pulled out of what Millie says and folded into the brief", async () => {
  const { takeNotes, withNotes } = await import("../src/cases.ts");
  assert.deepEqual(takeNotes("Got it, noted. [NOTE: No body cam footage exists.] Next item?"), { reply: "Got it, noted. Next item?", notes: ["No body cam footage exists."] });
  assert.deepEqual(takeNotes("Okay."), { reply: "Okay.", notes: [] });
  assert.equal(withNotes("S.", []), "S.");
  assert.match(withNotes("S.", ["2026-12-10: No footage"]), /trust these over it: 2026-12-10: No footage\.$/);
});
