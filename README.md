<img src="icon.svg" width="80" height="80" alt="Secretary icon">

![version](https://img.shields.io/badge/version-v10.0.0-blue) ![license](https://img.shields.io/badge/license-MIT-green)

A phone number that answers for you.

Call or text **+1 604 262 1424**. Millie, an AI, picks up, says she's an AI, answers questions about Joshua's projects, and takes messages. Joshua gets every text and a one-line summary of every call on his phone.

**[secretary.jaybulb.com →](https://secretary.jaybulb.com)**

## Features

- **Calls.** A real voice (ElevenLabs), talks until you say bye, never cuts out on a pause.
- **Languages.** Texts are answered in whatever language they arrive in. Callers who press 9 or say "français" carry on in French.
- **Texts.** A reply in about two seconds. Your message reaches Joshua even if the AI is down.
- **Knows the work.** Reads the project list on jaybulb.com once a day: what each one does, the link, the price.
- **Urgent calls ring through.** Say it's urgent and it connects you to Joshua's cell, unless he has texted `quiet on`: then Millie takes a message and every forward waits for one digest when he texts `quiet off`.
- **Calls for Joshua.** Text Millie `call 604-555-1234 ask about their hours` from Joshua's phone (or hit `/call/start`) and she dials, then texts back a live transcript link. Give it a number and a goal, and it dials and works toward it. It waits out hold music, presses menu keys, and when a real agent asks for Joshua's PIN it rings him in, then takes the call back once he hangs up.
- **Callbacks.** Ask for a callback and Millie asks when suits you, then texts Joshua the time and what it's about.
- **Inbox.** Joshua texts `inbox` and gets a private page with every call and text thread from the last week.
- **Remembers you.** A short note per caller for 30 days, so returning people don't start over. Text `forget me` to erase it.
- **Transcripts.** Every call ends with a text to Joshua and a private link to the full dialogue, live while the call runs, kept 7 days.
- **Spam proof.** Spoofed caller IDs are turned away and Joshua can text `block` or `unblock` with a number.
- **Limits.** 30 texts and 5 calls a day per number, signed requests only, 20 turns max per inbound call.
- **Free to run.** Gemini's free tier answers, Claude when it has credit, Workers AI as a backup.

## How it works

Twilio holds the number and does speech to text. A Cloudflare Worker (`src/index.ts`) decides what to say and keeps threads, caller notes and transcripts in KV. The landing page is in `landing/`, served by the same Worker.

<img src="architecture.svg" width="600" alt="Architecture">

How to use it, change it and what it costs: [docs/USAGE.md](docs/USAGE.md). Brand: [brand/BRAND.md](brand/BRAND.md). Privacy: [PRIVACY.md](PRIVACY.md).

## Run it

```
npm test
npx wrangler deploy
```

Secrets: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `TRIGGER_SECRET`, `GEMINI_API_KEY`, `ELEVENLABS_API_KEY`, and optionally `ANTHROPIC_API_KEY`. Set each with `npx wrangler secret put NAME`.
