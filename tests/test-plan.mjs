import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePlan, parseConfirm } from "../src/plan.ts";

const FAMILY = { mom: "+16045550101", dad: "+16045550102" };

test("parsePlan reads names, numbers and the question", () => {
  assert.deepEqual(parsePlan("plan mom, dad Wildwood at 4 or 7?", FAMILY), { numbers: ["+16045550101", "+16045550102"], q: "Wildwood at 4 or 7?" });
  assert.deepEqual(parsePlan("Plan mom,604-555-1234 dinner Sunday?", FAMILY), { numbers: ["+16045550101", "+16045551234"], q: "dinner Sunday?" });
  assert.equal(parsePlan("plan to call later"), null);
  assert.equal(parsePlan("plan mom", FAMILY), null);
  assert.equal(parseConfirm("confirm 7pm Wildwood"), "7pm Wildwood");
});

test("family names come from the secret, and a missing or broken one only loses the names", async () => {
  const { nameFor } = await import("../src/plan.ts");
  const env = { CONTACTS: JSON.stringify(FAMILY) };
  assert.equal(nameFor(env, "+16045550101"), "Mom");
  assert.equal(nameFor(env, "+16045550199"), "604 555 0199");
  assert.equal(nameFor({}, "+16045550101"), "604 555 0101");
  assert.equal(nameFor({ CONTACTS: "oops" }, "+16045550101"), "604 555 0101");
});
