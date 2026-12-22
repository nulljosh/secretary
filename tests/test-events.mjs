// "What's on tonight": a Ticketmaster error is never read out as an empty evening.
import { test } from "node:test";
import assert from "node:assert/strict";
import { events } from "../src/extras.ts";

test("events: a refused key, an empty evening and a real one", async (t) => {
  const real = globalThis.fetch;
  t.after(() => void (globalThis.fetch = real));
  globalThis.fetch = async () => new Response('{"fault":{}}', { status: 401 });
  assert.equal(await events("bad"), "I couldn't get events right now.");
  globalThis.fetch = async () => Response.json({});
  assert.match(await events("k"), /couldn't find any events/);
  globalThis.fetch = async () => Response.json({ _embedded: { events: [{ name: "Canucks", dates: { start: { localTime: "19:00:00" } }, _embedded: { venues: [{ name: "Rogers Arena" }] } }] } });
  assert.equal(await events("k"), "Coming up in Vancouver: Canucks at Rogers Arena (19:00).");
});
