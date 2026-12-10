# Secretary

An AI receptionist on Twilio +1 604 262 1424, for other people (family, clients, people who find Joshua's apps). Not a tool for Joshua to build things by text.

- One Worker: `src/index.ts`. Live at secretary.jaybulb.com; Twilio webhooks point there (`/sms`, `/voice`, `/voice/status`). `workers_dev = true` keeps the old workers.dev address alive, since a custom domain switches it off.
- Replies: Claude if `ANTHROPIC_API_KEY` has credit, then Gemini (two free models, each with its own rate limit), then Workers AI. Voice: ElevenLabs (`ELEVENLABS_VOICE`, Bella), cached by text in KV, Polly when out of credit.
- Every inbound text is forwarded to `OWNER_PHONE` before the AI runs. Every call ends in a summary text from `/voice/status`.
- The assistant is Millie (named by Joshua's dad). Prompts and known callers live in `src/prompts.ts`. Keep replies to one or two sentences, plain text, no dashes, never invent facts about Joshua.
- Tests: `npm test` (node strips the types and runs the real helpers). Run them before every deploy.
- Testing live: sign fake Twilio webhooks with the auth token (Twilio console, account page) and send them from Joshua's own number, which is never forwarded or rate limited. A real call: have Twilio call the number from itself with scripted TwiML. Each costs cents.
- Outbound calls: [WAIT] holds silently, [PRESS digits] keys a menu, [TRANSFER] rings Joshua and Millie resumes after he hangs up. Swap a live call's goal with `wrangler kv key put goal:<CallSid>`.
- Joshua can text `quiet on`/`quiet off`, `inbox`, `call <number> <goal>`, `block <number>`, `unblock <number>`, `plan <names> <question>` (asks everyone, texts Joshua the roundup), `confirm <final>` (tells everyone in the plan), `reply [number] <msg>` (texts the last sender or a number as Millie), `status <note>` (24h availability Millie quotes, `status clear` wipes it) from OWNER_PHONE; parsers live in `src/screen.ts`. Any other text from OWNER_PHONE gets `ownerPrompt` (`src/prompts.ts`): Millie knows it is Joshua, skips the receptionist script, and reports the week's calls and texts.
- Files: `index.ts` routes, `ai.ts` replies, `outbound.ts` dialing and texts, `transcript.ts`, `screen.ts`, `memory.ts`, `prompts.ts`.
- Outbound call or text: `POST /call/start` or `/sms/start` with `Authorization: Bearer $(cat .trigger_secret.local)`.
- Quick text: `./scripts/sms.sh <to> "<body>"` (allowed in ~/.claude/settings.json, so Claude can send without a prompt).
- Landing (`landing/`) is laid out like Joshua Tree's: Tree Sans (Inter, OFL, in `landing/fonts`), its type scale, a fixed glass pill nav, 14 px tiles, a tech specs list and a story footer; cool neutrals (never beige) and one blue. Contact is info@jaybulb.com only. It keeps and a hero scene (`hero.css`, `hero.js`) that plays a real call and a real outbound errand on a tilted thread with dial keys drifting around it. Privacy lives in both `docs/PRIVACY.md` and `landing/privacy.html`; change them together.
- Brand: `brand/` (BRAND.md, tokens.css, mark.svg), `Secretary.icon`, accent `#0847c4`. The footer spells the number in keycaps.
