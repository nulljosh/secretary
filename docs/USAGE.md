# Using Secretary

Secretary is a phone number that answers for you: **+1 604 262 1424**. Save it in your contacts as Secretary.

## What it does

**Someone texts it.** It writes back a short, friendly reply, and you get the message on your phone right away: `Text from +1604...: what they said`. You get it even if the AI is down.

**Someone calls it.** Millie picks up in an ElevenLabs voice (Bella), says she is your AI assistant, listens, and talks with them until they are done. When they hang up, you get a text with everything they said: `Call from +1604...: what they said`. A hang-up with nothing said still reaches you as a missed call.

**Someone says it's urgent.** On a call, if they say it's urgent, an emergency, or insist on reaching you live, it texts you a heads-up and rings your cell from the Secretary number. No answer in 20 seconds and it tells them you have the message. Ordinary callers never ring through.

**Someone asks about Joshua's work.** It knows every project on jaybulb.com: what each one does, the link, the price, and whether it is on the App Store. It reads the list live from the site once a day, so a new project shows up on its own. On a call it says links as words, like airwell dot jaybulb dot com.

**You text it.** It replies like it would to anyone. Your own texts are not forwarded back to you.

**It calls someone for you.** Give it a number and a goal, like "get my Telus bill down from $120". It dials, says it is calling for you, sits through hold music, presses menu keys, and works toward the goal until it says goodbye. If a real agent asks for your PIN, your phone rings: say it, hang up, and Millie takes the call back. She never says your PIN or account number herself. You get a text with what the other side said.

**It texts someone for you.** Give it a number and the words. It sends them from the Secretary number.

It never invents facts about you. It does not know your calendar, email or plans, and says so.

## Make it call or text someone

Both need the trigger secret. It lives in `.trigger_secret.local` in this folder, which git ignores.

```
cd ~/Documents/Code/vault/secretary

# call with a goal
curl -X POST https://secretary.jaybulb.com/call/start \
  -H "Authorization: Bearer $(cat .trigger_secret.local)" \
  -H "content-type: application/json" \
  -d '{"to":"+18005551234","goal":"get my Telus bill down from $120 a month, ask about retention deals"}'

# send a text
curl -X POST https://secretary.trommatic.workers.dev/sms/start \
  -H "Authorization: Bearer $(cat .trigger_secret.local)" \
  -H "content-type: application/json" \
  -d '{"to":"+16045550100","body":"Running ten minutes late, sorry."}'
```

Or just ask Claude Code: "have Secretary call Telus and get my bill down".

## Which AI answers

**On calls** it's Samantha's model, Llama 3.3 70B on Cloudflare. If that takes longer than 0.8 seconds, Mistral races it. Gemini and a small Llama are behind them.

**On texts** it tries three in order and uses the first that works:

1. **Claude** (Sonnet 5.5), when the Anthropic key has credit. The monthly API credit refills Nov 2.
2. **Gemini 3.1 Flash Lite**, free tier, key named `secretary` in Google AI Studio. Under a second per reply.
3. **Workers AI** (Llama 3.1 8B), free daily quota shared with the other Workers, resets at 5pm Vancouver.

## Use your Mac by phone

1. Open the Secretary app on the Mac and switch on "Millie can use this Mac" at the bottom left.
2. Call 604 262 1424 from your phone and ask: "open my email", "close Safari", "look up sushi near me", "go to jaybulb dot com", "volume to 30", "pause the music", "turn the screen off", "what's open?".
3. She texts you a code. Read it back once and the rest of that call is open.

She can't type, click, read the screen or run commands, the app has to be open, and everything she does shows up in the call's transcript.

**Bigger jobs:** in the app, pick a folder next to "Claude works in". Then say "have Claude fix the typo in the readme". The plan arrives as a text. Reply `GO` and its code to start, and you get a text when it's done. It edits files in that folder only. Committing is up to you.

## Connect your calendar

Text `calendar` and your calendar's subscribe link (iCloud, Google or Outlook). Callers hear "busy" or "nothing booked". `calendar off` forgets it.

## What it costs

Each stranger gets 30 texts and 5 calls a day. Past that, texts get no reply and calls are rejected, so nobody can run up the bill. Your own number has no limit.


Twilio is the phone line. Rough rates: the number is about $1.15 a month, a text is about a cent, and a five minute call is about 25 cents, mostly speech recognition. The balance tops itself up to $30 from the Visa ending 7313 whenever it drops under $10. The AI is free unless Claude has credit. The ElevenLabs voice uses the starter plan's characters; fixed lines like the greeting are cached so they cost once.

## Change things

| Want to | Do |
|---|---|
| Change what it says | Edit `SYSTEM_PROMPT` in `src/index.ts`, then `npm run deploy` |
| Change the voice | Set `ELEVENLABS_VOICE` in `wrangler.toml` to another ElevenLabs voice id. When ElevenLabs is out of credit it falls back to Twilio's `Polly.Joanna-Neural` on its own |
| Send forwards somewhere else | `npx wrangler secret put OWNER_PHONE` |
| Swap an AI key | `npx wrangler secret put GEMINI_API_KEY` (or `ANTHROPIC_API_KEY`) |
| See what happened on a call | `npx wrangler tail` while it runs, or the Twilio call log |

## How it was tested (2026-10-29)

A real call through Twilio: the Secretary number called itself and played a scripted plumber. The full sentence came through and the summary text arrived on Joshua's phone. Texts were tested with signed webhooks, and an unsigned request gets a 403. A real outbound text was delivered. Hard questions ("is he free tomorrow, what's his email") get an honest "I don't know, I'll pass it along".

## Callbacks

When a caller or texter wants you to call them back, Millie asks when suits them and you get a text like `Callback requested by +1604...: tomorrow after 3pm, about a quote`.

## Quiet hours

Text `quiet on` before bed or a meeting. Nothing reaches your phone: urgent callers get "Joshua isn't taking calls right now" and their message is saved. Text `quiet off` and you get one digest of everything that came in.

## Languages

Texts get a reply in the language they were written in. On a call, pressing 9 or saying "français" after the greeting switches the rest of the call to French.

## Inbox

Text Millie `inbox` from your phone. She replies with a private link that lists every call and text thread from the last week, newest first, each opening its transcript.

## Calling by text

From your own phone, text Millie `call 604-555-1234 find out if they have the part in stock`. She dials right away and texts back a link to read along. Texts from any other number are never treated as commands.

## Transcripts and blocking

Every call ends with a text that carries a private link to the full dialogue. Open it while a call is running and it refreshes itself every five seconds. Links last a week.

Text Millie `block +16045551234` to stop a number from reaching you, and `unblock +16045551234` to undo it.
