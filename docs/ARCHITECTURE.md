# Architecture

Secretary is a phone number that answers for you. Someone calls it and has a real spoken conversation. Someone texts it and gets a written reply. An AI does the talking (Claude when it has credit, otherwise free Gemini or Workers AI), and it remembers the thread, so the caller does not have to repeat themselves. It can also work the other way around and place a call or send a text on your behalf with a goal in mind, like chasing a refund or cancelling a subscription.

The number comes from Twilio, the phone company that lets software send and receive calls and texts. Everything else is one small program running on Cloudflare's network. A thread is kept for an hour, a short note per caller for 30 days, and call transcripts for 7 days.

## How it runs

Someone texts the number. Twilio hands the message to Secretary, the AI writes a reply, and Twilio sends it back. Someone calls instead: Secretary answers with a greeting, listens for them to finish speaking, passes what they said to the AI along with the rest of the conversation, speaks the answer aloud, and listens again. That loop repeats until the AI says goodbye. When the call ends, Twilio tells Secretary, and Secretary texts Joshua what the caller said. Every inbound text is forwarded to Joshua too, before the AI even answers.

Going the other way, you give Secretary a phone number and what you want out of the call or text, along with a password so only you can do it. Secretary tells Twilio to dial, and the AI runs the conversation with that goal in mind. It waits through hold music, presses menu keys, and when a human agent asks for a PIN it rings your phone, then takes the call back after you hang up.

| File | What it owns |
|---|---|
| `src/ai.ts` | Which AI answers, for calls and for texts, and the inbound prompt with the live project list. |
| `src/turn.ts` | One Durable Object per call. Holds its history for an hour and works on the answer while Twilio is still waiting out the pause. |
| `src/voice.ts`, `src/lines.ts` | Turning a line into speech, and the fixed lines and goodbyes. |
| `src/live.ts` | The feed the Mac app listens to, lines typed in the app, and the way to the Mac. |
| `src/owner.ts` | Joshua's own calls and texts, and the texted code that opens the private half. |
| `src/desk.ts` | What Joshua may do on his Mac by phone, and the checks before it happens. The Mac's side is `macos/Secretary/Desk.swift`. |
| `src/transcript.ts` | Signed transcript links and the transcript page. |
| `src/memory.ts` | The 30-day note per caller: recall into the prompt, rewrite after each conversation, forget on request. |
| `src/screen.ts` | Spoofed caller ID check and the block list. |
| `src/prompts.ts` | Millie's instructions: inbound, text and call rules, the outbound goal prompt, and known callers like Joshua's dad. |
| `src/index.ts` | Cloudflare Worker. Routes inbound `/sms`, `/voice`, `/voice/gather` (speech result handler), `/voice/status` (call ended, texts Joshua the summary), `/el/postcall` (the same for an ElevenLabs Agents call), and outbound `/call/start`, `/sms/start`. Manages thread history in KV with 1-hour expiry per phone number or call SID. Twilio signature verification, XML escaping, TwiML response generation. |
| `wrangler.toml` | Cloudflare Worker config. Binds KV namespace `CONVOS` for conversation history and `AI` for Workers AI. Secrets: `OWNER_PHONE` (where forwards go), `CONTACTS` (family by name), Twilio account SID, auth token, phone number; Anthropic and Gemini keys (both optional); trigger secret for outbound access. |

## External services

- **Twilio**: Sends and receives SMS, handles voice calls, validates webhook signatures via HMAC-SHA1
- **Anthropic Claude API**: first choice for replies, when the key has credit (max 300 tokens per reply)
- **ElevenLabs**: the call voice (Bella), cached by text in KV, with Polly as the fallback when credit runs out
- **Gemini API**: free tier, `gemini-3.1-flash-lite` and `gemini-2.5-flash-lite`, second for texts and a late backup on calls
- **Workers AI**: calls run on `llama-3.3-70b-instruct-fp8-fast`, with `mistral-small-3.1-24b-instruct` racing in after 0.8 seconds. `llama-3.1-8b-instruct-fast` is the last resort for everything

## Brand

`brand/` holds the design system: `BRAND.md`, `tokens.css`, `mark.svg` and the 1024 icon. `Secretary.icon` is the Icon Composer bundle. The landing's own `landing/tokens.css` follows Plank and Keyrate (neutral paper and ink, one accent), and uses the same blue, `#0847c4`.

## Gotchas

Twilio signature verification uses HMAC-SHA1 without timestamp/replay protection. Replay defense should be added if abuse shows up. Adding a custom domain turns the workers.dev address off unless `workers_dev = true` is set; Twilio webhooks point at secretary.jaybulb.com. Workers AI shares its daily quota with every other Worker on the account.
