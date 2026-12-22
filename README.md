<img src="icon.svg" width="80" height="80" alt="Secretary icon">

![version](https://img.shields.io/badge/version-v12.0.1-blue) ![license](https://img.shields.io/badge/license-MIT-green)

A phone number that answers for you.

Call or text **+1 604 262 1424**. Millie, an AI, picks up, says she's an AI, answers questions about Joshua's projects, and takes messages. Joshua gets every text and a one-line summary of every call.

[secretary.jaybulb.com](https://secretary.jaybulb.com)

## Features

- **Calls and texts.** A real voice, replies in about two seconds, answers in whatever language you use.
- **Urgent calls ring through** to Joshua's cell. Text `quiet on` and they wait for one digest instead.
- **Calls for Joshua.** Text `call 604-555-1234 ask about their hours` and Millie dials, works through hold music and menus, and sends back a transcript.
- **Knows a voicemail.** She leaves a short message after the beep, without saying why she called, and never leaves an order on a machine.
- **Places an order he approved.** She says it the moment they pick up, repeats it if nobody heard, never goes over his limit, and tells him plainly if it didn't go through.
- **Live in a Mac app.** Every word of a call as it's said, with the last seven days on the side. Type a line and Millie cuts in and says it.
- **Easy to interrupt.** Talk over her and she stops and answers that. She stays on until you say goodbye, or a few seconds after she does.
- **Works the Mac.** Joshua can phone in and have her open or close an app, open a site, change the volume, play music or turn the screen off. It's that list and nothing else, it's off until he switches it on in the app, and every call needs a fresh code.
- **Hands Claude bigger jobs.** He asks on a call, Claude Code reads one folder he picked and the plan arrives as a text. Files change only after he texts back that plan's code, and Claude never gets a shell, a commit or a push.
- **Answers Joshua himself.** He can ask for the weather, his messages, his list, or anything else, which goes to [Samantha](https://turing.jaybulb.com), his own AI. Private things need a code texted to his phone.
- **Reads his calendar.** Callers hear "busy" or "nothing booked" for the time they ask about, and never what it is.
- **Remembers callers** for 30 days. Text `forget me` to erase it.
- **Screens spam.** Spoofed caller IDs are turned away, and `block` works on any number.
- **Our own AI on the phone.** Calls run on the model behind Samantha, on Cloudflare. She starts on an answer while you finish your sentence, and a second model races in if the first is slow.

## How it works

Twilio holds the number. A Cloudflare Worker (`src/index.ts`) decides what to say and keeps threads and transcripts in KV. A Durable Object (`src/live.ts`) streams each call to the Mac app in `macos/`, and another (`src/turn.ts`) holds each call's history and the answer she's working on.

<img src="docs/architecture.svg" width="600" alt="Architecture">

More: [usage](docs/USAGE.md), [brand](brand/BRAND.md), [privacy](docs/PRIVACY.md).

## Run it

```
npm test
npx wrangler deploy
./macos/build.sh install   # the Mac app, macOS 13 or later
```

Secrets (`npx wrangler secret put NAME`): `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `OWNER_PHONE`, `CONTACTS` (family by name, as JSON), `TRIGGER_SECRET`, `GEMINI_API_KEY`, `ELEVENLABS_API_KEY`, optionally `ANTHROPIC_API_KEY`, `TICKETMASTER_API_KEY` (for "what's on tonight" events).
