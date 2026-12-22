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
  assert.match(await listen({}, "https://x", "/g?goal=x", "<Say>Hi</Say>", false), /bargeIn="true"/);
  assert.match(await listen({}, "https://x", "/g?goal=x", "<Say>Hi</Say>", false, false, ["a"], true), /bargeIn="false"/);
});

test("notes are pulled out of what Millie says and folded into the brief", async () => {
  const { takeNotes, withNotes } = await import("../src/cases.ts");
  assert.deepEqual(takeNotes("Got it, noted. [NOTE: No body cam footage exists.] Next item?"), { reply: "Got it, noted. Next item?", notes: ["No body cam footage exists."] });
  assert.deepEqual(takeNotes("Okay."), { reply: "Okay.", notes: [] });
  assert.equal(withNotes("S.", []), "S.");
  assert.match(withNotes("S.", ["2026-12-10: No footage"]), /trust these over it: 2026-12-10: No footage\.$/);
});

test("checklist ticks from the app close items; open items sorted by importance", async () => {
  const { applyTicks, safeSummary } = await import("../src/cases.ts");
  const c = { TITLE: "T", CHECKLIST: [{ i: "1", label: "Low", lev: 1 }, { i: "2", label: "High", lev: 9 }, { i: "3", label: "Ticked", lev: 50 }] };
  applyTicks(c, [{ item_index: 3, completed: true }]);
  const s = safeSummary(c, 0, { name: "J" });
  assert.match(s, /Open items: High; Low\./);
});

test("tags: remember saves, weather and ask become answers", async () => {
  const { runTags, remembered, sky } = await import("../src/extras.ts");
  const m = new Map();
  const kv = { get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v) };
  assert.equal(await runTags("Got it. [REMEMBER: buy milk]", kv, async () => ""), "Got it.");
  assert.match((await remembered(kv))[0], /buy milk$/);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ answer: "I couldn't find anything on that, so I'm not going to make something up." }) });
  assert.equal(await runTags("[ASK: what is x]", kv, async (q) => `fallback ${q}`), "fallback what is x");
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ answer: "About 238,855 miles." }) });
  assert.equal(await runTags("[ASK: moon distance]", kv, async () => "no"), "About 238,855 miles.");
  globalThis.fetch = realFetch;
  assert.equal(sky(0), "clear"); assert.equal(sky(61), "rainy"); assert.equal(sky(95), "stormy");
});

test("done tags match the right open item", async () => {
  const { matchItem, takeDone, openItems } = await import("../src/cases.ts");
  const items = openItems({ CHECKLIST: [
    { i: "4", label: "Hospital discharge records" }, { i: "5", label: "Pain journal - daily entries" },
    { i: "23", label: "Request GP pre-incident records - establish baseline" }, { i: "9", label: "Done one", done: true } ] }, 0);
  assert.equal(items.length, 3);
  assert.equal(matchItem(items, "Hospital discharge records").i, "4");
  assert.equal(matchItem(items, "pain journal").i, "5");
  assert.equal(matchItem(items, "daily pain journal entries").i, "5");
  assert.equal(matchItem(items, "GP records").i, "23");
  assert.equal(matchItem(items, "something unrelated"), null);
  assert.deepEqual(takeDone("Noted. [DONE: Pain journal] Next, the GP records."), { reply: "Noted. Next, the GP records.", done: ["Pain journal"] });
});

test("tags work with or without brackets; plain notes that settle an item count", async () => {
  const { pullTag, takeDone, noteSettles, matchItem } = await import("../src/cases.ts");
  const { runTags } = await import("../src/extras.ts");
  assert.deepEqual(pullTag("REMEMBER: Buy milk.", "REMEMBER"), { reply: "", values: ["Buy milk."] });
  assert.deepEqual(pullTag("Got it. REMEMBER: buy milk", "REMEMBER"), { reply: "Got it.", values: ["buy milk"] });
  assert.deepEqual(pullTag("I remember: nothing", "REMEMBER"), { reply: "I remember: nothing", values: [] });
  assert.deepEqual(takeDone("Noted. [done: Pain journal]").done, ["Pain journal"]);
  assert.ok(noteSettles("Joshua confirmed he has the hospital discharge records."));
  assert.ok(!noteSettles("The hearing moved to March."));
  assert.equal(matchItem([{ i: "4", label: "Hospital discharge records" }, { i: "5", label: "Pain journal - daily entries" }], "Joshua confirmed he has the hospital discharge records.").i, "4");
  const m = new Map(); const kv = { get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v) };
  const real = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ current: { temperature_2m: 8, weather_code: 3 }, daily: { temperature_2m_max: [11], temperature_2m_min: [4], precipitation_probability_max: [90] } }) });
  assert.match(await runTags("WEATHER", kv, async () => ""), /8 degrees and cloudy/);
  globalThis.fetch = real;
});

test("events: what's on tonight from Ticketmaster, or a plain no without a key", async () => {
  const { runTags } = await import("../src/extras.ts");
  const m = new Map();
  const kv = { get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v) };
  const real = globalThis.fetch;
  let asked = "";
  globalThis.fetch = async (u) => {
    asked = String(u);
    return { ok: true, json: async () => ({ _embedded: { events: [{ name: "Canucks vs Flames", dates: { start: { localTime: "19:00:00" } }, _embedded: { venues: [{ name: "Rogers Arena" }] } }] } }) };
  };
  assert.match(await runTags("[EVENTS]", kv, async () => "", "KEY"), /Canucks vs Flames at Rogers Arena \(19:00\)/);
  assert.match(asked, /apikey=KEY/);
  globalThis.fetch = async () => ({ ok: true, json: async () => ({}) });
  assert.match(await runTags("EVENTS", kv, async () => "", "KEY"), /couldn't find any events/);
  globalThis.fetch = real;
  assert.match(await runTags("[EVENTS]", kv, async () => ""), /can't look up events/);
});

test("removing a tag leaves clean speech", async () => {
  const { pullTag } = await import("../src/cases.ts");
  assert.equal(pullTag("Noted. [DONE: x]. Next item.", "DONE").reply, "Noted. Next item.");
});
