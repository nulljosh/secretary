// node --test tests/ Node strips the TypeScript types, so this runs the Worker's real helpers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { parsePortfolio, isGoodbye, verifyTwilioSignature, xmlEscape, listen } from "../src/index.ts";

const row = (site, name, about, price, link, label) =>
  `<li><div class="who"><a href="${site}">${name}</a><span>${about}</span></div><span class="price">${price}</span><a class="button" href="${link}">${label}</a></li>`;

test("portfolio rows say where each project lives", () => {
  const html = [
    row("https://pan.jaybulb.com", "Pan", "Graphing calculator", "$0.99", "https://apps.apple.com/app/id1", "App Store"),
    row("https://joshuatree.jaybulb.com", "Joshua Tree", "An operating system", "Free", "https://github.com/nulljosh/joshuatree", "GitHub"),
    row("https://mailbag.jaybulb.com", "Mailbag", "Inbox zero, one button", "On the web", "https://mailbag.jaybulb.com", "Open"),
    row("https://doorstock.jaybulb.com", "Doorstock", "Garage door inventory &amp; jobs", "Free", "https://apps.apple.com/app/id2", "App Store"),
  ].join("");
  const lines = parsePortfolio(html).split("\n");
  assert.equal(lines.length, 4);
  assert.match(lines[0], /^- Pan: Graphing calculator\. https:\/\/pan\.jaybulb\.com\. \$0\.99, on the App Store/);
  assert.match(lines[1], /Joshua Tree.*not on the App Store, code on GitHub/);
  assert.match(lines[2], /Mailbag.*web only, not on the App Store/);
  assert.match(lines[3], /inventory & jobs/);
  assert.equal(parsePortfolio("<html>nothing here</html>"), "");
});

test("only a real goodbye hangs up", () => {
  assert.ok(isGoodbye("Thanks for calling. Goodbye."));
  assert.ok(isGoodbye("good bye now"));
  assert.ok(isGoodbye("Merci, au revoir."));
  assert.ok(!isGoodbye("Anything else?"));
});

test("Twilio signatures are checked", async () => {
  const env = { TWILIO_AUTH_TOKEN: "test-token" };
  const url = "https://secretary.jaybulb.com/sms";
  const params = { From: "+15550001234", Body: "hi & bye" };
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const good = createHmac("sha1", env.TWILIO_AUTH_TOKEN).update(data).digest("base64");
  const req = (sig) => ({ headers: { get: () => sig } });
  assert.equal(await verifyTwilioSignature(req(good), env, url, params), true);
  assert.equal(await verifyTwilioSignature(req("forged"), env, url, params), false);
  assert.equal(await verifyTwilioSignature(req(null), env, url, params), false);
  assert.equal(await verifyTwilioSignature(req(good), env, url, { ...params, Body: "changed" }), false);
});

test("replies can't break the TwiML", () => {
  assert.equal(xmlEscape(`<Hangup/> & "x"`), `&lt;Hangup/&gt; &amp; "x"`);
});

test("a call never ends on one pause", async () => {
  const twiml = await listen({}, "https://x", "/voice/gather", "<Say>Hi</Say>", true);
  assert.equal((twiml.match(/<Gather /g) || []).length, 2);
  assert.doesNotMatch(twiml, /bargeIn="false"/); // talking over her stops her
  assert.match(twiml, /Are you still there\?/);
  assert.match(twiml, /let Joshua know you called\. Goodbye\.<\/Say>$/);
  const outbound = await listen({}, "https://x", "/voice/gather?goal=x", "<Say>Hi</Say>", false);
  // Outbound waits out hold music: silence loops back instead of hanging up.
  assert.match(outbound, /<Redirect>\/voice\/gather\?goal=x<\/Redirect>$/);
});

test("French calls switch recognition language and model", async () => {
  const twiml = await listen({}, "https://x", "/voice/gather", "<Say>Bonjour</Say>", true, true);
  assert.match(twiml, /language="fr-CA"/);
  assert.match(twiml, /speechModel="default"/);
  assert.match(await listen({}, "https://x", "/voice/gather", "", true), /input="speech dtmf" numDigits="1"/);
  assert.match(twiml, /toujours là/);
});

test("only an APPROVED ORDER goal lets Millie buy, and she owns up to being an AI", async () => {
  const { outboundSystemPrompt, isApprovedOrder } = await import("../src/prompts.ts");
  const plain = outboundSystemPrompt("cancel the gym membership");
  assert.match(plain, /Never invent account details or agree to any purchase/);
  assert.match(plain, /honestly that you are Joshua's AI assistant/);
  const order = outboundSystemPrompt("APPROVED ORDER: two medium pizzas, cap $30");
  assert.doesNotMatch(order, /agree to any purchase/);
  assert.match(order, /approved this exact order/);
  assert.match(order, /never give or invent card numbers/);
  assert.ok(isApprovedOrder("  approved order: x"));
  assert.ok(!isApprovedOrder("please do an approved order: x"));
});

test("call triggers take the main secret or the machine key, nothing else", async () => {
  const { triggerOk } = await import("../src/outbound.ts");
  const env = { TRIGGER_SECRET: "main", MACHINE_TRIGGER: "imac" };
  assert.ok(triggerOk("Bearer main", env));
  assert.ok(triggerOk("Bearer imac", env));
  assert.ok(!triggerOk("Bearer ", env));
  assert.ok(!triggerOk("Bearer undefined", { TRIGGER_SECRET: "main" }));
  assert.ok(!triggerOk("Bearer nope", env));
});

test("spoken replies on outbound calls stay short enough to voice in time", async () => {
  const { spokenCap } = await import("../src/index.ts");
  const long = "I'd like two medium pizzas with pepperoni and bacon. ".repeat(5) + "The address is 1 Main Street.\n\nThe name is Joshua. Could you confirm the total?";
  const out = spokenCap(long);
  assert.ok(out.length <= 280, out.length);
  assert.match(out, /^I'd like two medium pizzas/);
  assert.match(out, /[.!?]$/);
  assert.ok(!out.includes("1 Main Street"));
  assert.equal(spokenCap("Short and fine."), "Short and fine.");
  const tagged = "x ".repeat(200) + "[TRANSFER]";
  assert.ok(spokenCap(tagged).endsWith("[TRANSFER]"));
});

test("order calls give one piece at a time", async () => {
  const { outboundSystemPrompt } = await import("../src/prompts.ts");
  assert.match(outboundSystemPrompt("APPROVED ORDER: x"), /three short turns/);
});

test("order calls finish as soon as the order is accepted", async () => {
  const { outboundSystemPrompt } = await import("../src/prompts.ts");
  const p = outboundSystemPrompt("APPROVED ORDER: x");
  assert.match(p, /who it is for and the callback number, digit by digit, then a short thanks ending in the word goodbye/);
  assert.match(p, /leave out the time or the total, ask once/);
  assert.match(p, /delivery you must give the address, name and callback number before you say goodbye/);
  assert.doesNotMatch(p, /Sam|five five five/); // a real looking sample gets copied into real orders
  assert.match(p, /No read back, no new questions/);
  assert.match(p, /Never ask them to read anything back/);
});

test("order calls open with the order and repeat it instead of going silent", async () => {
  const { orderLines } = await import("../src/index.ts");
  const [first, retry] = orderLines('APPROVED ORDER: pickup. OPENING: "Hi, one roll for pickup, please." Cap $20');
  assert.equal(first, "Hi, one roll for pickup, please.");
  assert.equal(retry, "Hi, can you hear me? One roll for pickup, please.");
  assert.match(orderLines("APPROVED ORDER: x")[0], /AI assistant/);
  assert.deepEqual(orderLines('cancel the gym. OPENING: "Hi"'), []);
  const twiml = await listen({}, "https://x", "/voice/gather?goal=x", "<Say>A</Say>", false, false, ["<Say>B</Say>", "<Say>B</Say>"], true);
  const gathers = twiml.match(/<Gather [^>]*>/g);
  assert.equal(gathers.length, 3);
  assert.match(gathers[0], /goal=x" .*speechTimeout="1".*timeout="6" bargeIn="false"/);
  assert.match(gathers[1], /goal=x&amp;again=order" .*bargeIn="true"/); // a person can talk over a repeat
  assert.match(twiml, /<Redirect>[^<]*again=order<\/Redirect>/);
  const reply = await listen({}, "https://x", "/voice/gather?goal=x", "<Say>A</Say>", false, false, ["<Say>B</Say>"]);
  assert.match(reply, /speechTimeout="2".*timeout="8".*again=still/);
});

test("an OPENING is read whole or the call is refused", async () => {
  const { openingLine, openingError } = await import("../src/prompts.ts");
  assert.equal(openingLine('APPROVED ORDER: x. OPENING: "Hi, one 14" pepperoni pizza, please." Cap $20'), 'Hi, one 14" pepperoni pizza, please.');
  assert.equal(openingLine("APPROVED ORDER: x. OPENING: “Hi, one roll for pickup”"), "Hi, one roll for pickup");
  assert.equal(openingLine('APPROVED ORDER: x. OPENING: "Hi, one roll" Cap $20. Say "thanks".'), "Hi, one roll");
  assert.equal(openingError('APPROVED ORDER: x. OPENING: "Hi."'), null);
  assert.equal(openingError("APPROVED ORDER: x"), null);
  assert.ok(openingError("APPROVED ORDER: x. OPENING: Hi, one roll"));
  assert.ok(openingError(`APPROVED ORDER: x. OPENING: "${"a".repeat(281)}"`));
  const { dial } = await import("../src/outbound.ts");
  const { res, data } = await dial({}, "https://x", "+16045550123", "APPROVED ORDER: x. OPENING: Hi"); // returns before Twilio is called
  assert.equal(res.status, 400);
  assert.ok(data.message && !data.sid);
});

test("an order is never reported as placed when she turned it down or only reached a recording", async () => {
  const { declinedOrder } = await import("../src/prompts.ts");
  const { noReplySummary, PICKED_UP } = await import("../src/transcript.ts");
  assert.ok(declinedOrder(["One roll, please.", "That's over, so Joshua will call back. Goodbye."]));
  assert.ok(!declinedOrder(["Great, that's for Sam, callback number 604. Goodbye!"]));
  const open = [{ role: "user", content: PICKED_UP }, { role: "assistant", content: "One roll, please." }];
  const rec = [...open, { role: "user", content: "Thanks for calling, please hold." }, { role: "assistant", content: "[WAIT]" }];
  assert.match(noReplySummary(rec), /only a recording/);
  assert.equal(noReplySummary([...rec, { role: "user", content: "Sure, twenty minutes." }, { role: "assistant", content: "Thanks, goodbye!" }]), null);
});

test("the pick up marker never shows as something they said", async () => {
  const { cleanTranscript, noReplySummary, PICKED_UP } = await import("../src/transcript.ts");
  const h = [{ role: "user", content: PICKED_UP }, { role: "assistant", content: "One roll, please." }];
  assert.deepEqual(cleanTranscript(h), [{ who: "millie", text: "One roll, please." }]);
  assert.match(noReplySummary(h), /before they answered/);
});

test("the live feed builds a call line by line", async () => {
  const { applyEvent, partialFor } = await import("../src/live.ts");
  let c = applyEvent(undefined, { sid: "CA1", start: { dir: "out", who: "+16045550123" } }, 1);
  assert.equal(c.state, "ringing");
  c = applyEvent(c, { sid: "CA1", answered: true, reply: "One roll, please." }, 2);
  assert.equal(c.state, "live");
  assert.equal(partialFor(c, "sure  that will "), "sure that will");
  c = applyEvent(c, { sid: "CA1", asked: "Can you hear me?", said: "Sure, twenty minutes." }, 3);
  assert.equal(partialFor(c, "Sure, twenty"), null); // arrived after the whole line
  c = applyEvent(c, { sid: "CA1", reply: "[PRESS 1]" }, 4);
  c = applyEvent(applyEvent(c, { sid: "CA1", reply: "[WAIT]" }, 5), { sid: "CA1", reply: "[WAIT]" }, 6);
  assert.deepEqual(c.lines.map((l) => `${l.who}: ${l.text}`), ["millie: One roll, please.", "millie: Can you hear me?", "them: Sure, twenty minutes.", "note: Pressed 1", "note: On hold"]);
  c = applyEvent(c, { sid: "CA1", end: "completed" }, 7);
  c = applyEvent(c, { sid: "CA1", summary: "Ordered." }, 9);
  assert.equal([c.state, c.ended, c.summary].join(), "ended,7,Ordered.");
  assert.equal(applyEvent(c, { sid: "CA1", answered: true }, 10).state, "ended"); // a late event can't reopen it
});

test("a case call is listed on the live feed without a word of it", async () => {
  const { applyEvent, partialFor } = await import("../src/live.ts");
  assert.equal(applyEvent(undefined, { sid: "CA2", said: "secret" }, 1), null); // never announced, so dropped
  let c = applyEvent(undefined, { sid: "CA2", start: { dir: "out", who: "+16045550123", private: true } }, 1);
  c = applyEvent(c, { sid: "CA2", answered: true, reply: "secret", said: "secret", asked: "secret", note: "secret", summary: "secret" }, 2);
  assert.ok(!JSON.stringify(c).includes("secret"));
  assert.equal(partialFor(c, "secret"), null);
});

test("the app's key can watch calls but not place them", async () => {
  const { liveOk } = await import("../src/live.ts");
  const { triggerOk } = await import("../src/outbound.ts");
  const { transcriptSig } = await import("../src/transcript.ts");
  const env = { TRIGGER_SECRET: "main", MACHINE_TRIGGER: "imac" };
  const key = `Bearer ${await transcriptSig("imac", "live")}`;
  assert.ok(await liveOk(key, env));
  assert.ok(!triggerOk(key, env));
  assert.ok(!(await liveOk("Bearer imac", env)));
  assert.ok(!(await liveOk("", {})));
});

test("the project list still reads without prices", () => {
  const row = '<div class="who"><a href="https://x.jaybulb.com">X</a><span>Does x</span></div>';
  assert.equal(parsePortfolio(row + '<a class="button" href="https://github.com/n/x">GitHub</a></li>'), "- X: Does x. https://x.jaybulb.com. not on the App Store, code on GitHub https://github.com/n/x");
  assert.equal(parsePortfolio(row + "</li>"), "- X: Does x. https://x.jaybulb.com. web only, not on the App Store");
});

test("a slow model gets a second one racing it, and a failed one is replaced at once", async () => {
  const { firstAnswer } = await import("../src/ai.ts");
  const after = (ms, v) => () => new Promise((ok, no) => setTimeout(() => (v instanceof Error ? no(v) : ok(v)), ms));
  let second = 0;
  const counted = (f) => () => (second++, f());
  assert.equal(await firstAnswer([after(5, "a"), counted(after(5, "b"))], 40), "a");
  assert.equal(second, 0); // quick answers never cost a second request
  assert.equal(await firstAnswer([after(300, "a"), after(5, "b")], 20), "b");
  assert.equal(await firstAnswer([after(40, "a"), after(300, "b")], 20), "a"); // the first can still win
  const t = Date.now();
  assert.equal(await firstAnswer([after(5, new Error("429")), after(5, "b")], 2000), "b");
  assert.ok(Date.now() - t < 500);
  assert.equal(await firstAnswer([after(30, new Error("x")), after(5, "")], 10), "");
});

test("calls get a short project list", async () => {
  const { spokenList } = await import("../src/ai.ts");
  const list = "- X: Does x. https://x.jaybulb.com. $2, on the App Store https://apps.apple.com/app/id1\n- Y: Does y. https://y.jaybulb.com. not on the App Store, code on GitHub https://github.com/n/y\n- Z: Does z. https://z.jaybulb.com. web only, not on the App Store";
  assert.equal(spokenList(list), "- X: Does x. x.jaybulb.com. $2 App Store.\n- Y: Does y. y.jaybulb.com. GitHub.\n- Z: Does z. z.jaybulb.com. Web.");
});
