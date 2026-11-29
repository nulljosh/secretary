// Quiet hours: forwards are held while quiet and come back as a digest on "quiet off".
import { test } from "node:test";
import assert from "node:assert/strict";
import { notify, setQuiet } from "../src/outbound.ts";

const env = () => {
  const m = new Map();
  return { CONVOS: { get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v), delete: async (k) => void m.delete(k) }, OWNER_PHONE: "+1" };
};

test("held while quiet, digest on quiet off", async () => {
  const e = env();
  await setQuiet(e, true);
  await notify(e, "Text from +1604: hi");
  await notify(e, "Missed call from +1778, nothing said.");
  const out = await setQuiet(e, false);
  assert.match(out[0], /2 while you were away/);
  assert.match(out[0], /Text from \+1604: hi/);
  assert.equal(await e.CONVOS.get("quiet"), null);
  assert.deepEqual(await setQuiet(e, false), ["Quiet hours off. Nothing came in."]);
});
