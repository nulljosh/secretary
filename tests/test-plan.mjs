import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePlan, parseConfirm } from "../src/plan.ts";

test("parsePlan reads names, numbers and the question", () => {
  assert.deepEqual(parsePlan("plan mom, dad Wildwood at 4 or 7?"), { numbers: ["+16042408966", "+16042400180"], q: "Wildwood at 4 or 7?" });
  assert.deepEqual(parsePlan("Plan mom,604-555-1234 dinner Sunday?"), { numbers: ["+16042408966", "+16045551234"], q: "dinner Sunday?" });
  assert.equal(parsePlan("plan to call later"), null);
  assert.equal(parsePlan("plan mom"), null);
  assert.equal(parseConfirm("confirm 7pm Wildwood"), "7pm Wildwood");
});
