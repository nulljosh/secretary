// Agent tools: locked behind their own key, and a transfer never rings Joshua in quiet hours.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import worker from "../src/index.ts";

const OWNER = "+16045550100";

test("agent tools: key, transfer, quiet hours, callback, projects", async (t) => {
  const kv = new Map([["portfolio", "- Turing: an assistant. https://turing.example.com. web only, not on the App Store"]]);
  const texts = [], redirects = [];
  const env = {
    AGENT_KEY: "k", TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", OWNER_PHONE: OWNER, TWILIO_PHONE_NUMBER: "+16045550111",
    CONVOS: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => void kv.set(k, v), delete: async (k) => void kv.delete(k) },
  };
  const real = globalThis.fetch;
  t.after(() => void (globalThis.fetch = real));
  globalThis.fetch = async (u, init) => {
    if (String(u).includes("/Messages.json")) texts.push(init.body.get("Body"));
    else redirects.push(init.body.get("Twiml"));
    return Response.json({});
  };
  const tool = (name, body, key = "k") =>
    worker.fetch(new Request(`https://secretary.jaybulb.com/agent/${name}`, { method: "POST", headers: { authorization: `Bearer ${key}` }, body: JSON.stringify(body) }), env, {});
  const urgent = { call_sid: "CA1", from: "+16045550122", why: "water leak" };

  assert.equal((await tool("transfer", urgent, "wrong")).status, 401);
  assert.equal((await tool("transfer", { ...urgent, call_sid: "../x" })).status, 400);
  assert.equal(redirects.length, 0);

  assert.match(await (await tool("transfer", urgent)).text(), /Ringing Joshua/);
  assert.match(redirects[0], /<Dial [^>]*\/voice\/transferred">\+16045550100<\/Dial>/);
  assert.match(texts[0], /water leak/);

  kv.set("quiet", "1");
  assert.match(await (await tool("transfer", urgent)).text(), /isn't taking calls/);
  assert.equal(redirects.length, 1);
  assert.equal(texts.length, 1);
  assert.match(kv.get("held"), /water leak/);

  kv.delete("quiet");
  await tool("callback", { from: "+16045550122", when: "tomorrow", why: "a quote" });
  assert.equal(texts[1], "Call back 604 555 0122 tomorrow, a quote");

  assert.match(await (await tool("projects", {})).text(), /Turing/);
});

test("the ElevenLabs agent is given the tools the Worker answers", () => {
  const script = fileURLToPath(new URL("../scripts/elevenlabs-agent.mjs", import.meta.url));
  const { tools, agent } = JSON.parse(execFileSync(process.execPath, [script], { encoding: "utf8" }));
  const sent = Object.fromEntries(tools.map((t) => [new URL(t.api_schema.url).pathname, t.api_schema.request_body_schema?.required ?? []]));
  assert.deepEqual(sent, { "/agent/transfer": ["call_sid", "from", "why"], "/agent/callback": ["from", "when", "why"], "/agent/projects": [] });

  // The model must not be able to pick whose call is moved or who is calling.
  const transfer = tools[0].api_schema.request_body_schema.properties;
  assert.equal(transfer.call_sid.dynamic_variable, "system__call_sid");
  assert.equal(transfer.from.dynamic_variable, "system__caller_id");
  for (const t of tools) assert.ok(agent.conversation_config.agent.prompt.prompt.includes(t.name));
});
