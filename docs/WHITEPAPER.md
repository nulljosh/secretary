# Secretary Technical Whitepaper

**v10** | October 2026

Secretary is a phone number answered by an AI. Its assistant, Millie, picks up calls and texts for Joshua Trommel, answers questions about his work, takes messages, and puts urgent callers through to his cell. It runs on one Cloudflare Worker and a Twilio number, and costs close to nothing.

## The core loop

A phone call is a prompt and response loop once you take away the ears. Twilio does the hard parts that already exist: the number, turning speech into text, and playing audio back. For every turn it posts a webhook to the Worker. The Worker checks Twilio's signature, adds the turn to an hour of history, asks an AI for a reply, and answers with TwiML that speaks the reply and listens again.

Texts are the same loop with no audio.

## What makes it hold up

**It never goes silent.** On a call the answer comes from Llama 3.3 on Cloudflare, with Mistral racing in if it is slow. A text tries Claude when its key has credit, then two Gemini models on the free tier. A small Llama model sits behind all of them. If all of them fail, a text still gets an honest "I passed your message to Joshua", because the message was forwarded before the AI ran.

**Joshua never misses a message.** Every inbound text goes to his phone first. When a call ends, Twilio's status callback fires, and the Worker texts him what the caller said, summarized to one line when it runs long. A hang-up with nothing said becomes a missed call note.

**It books callbacks.** When someone wants Joshua to call back, Millie asks what time suits them and tags her reply with the time and the reason. The Worker strips the tag before anyone hears or reads it and texts Joshua one clean line. She never promises the exact time.

**Joshua can go quiet.** Texting `quiet on` holds every forward in KV and turns urgent transfers into taken messages. `quiet off` sends everything held as one digest. No timers, no schedule: it is a switch he flips.

**Calls feel like calls.** The voice is ElevenLabs, generated per reply and cached by its text, so the greeting is paid for once. Twilio waits about two seconds to be sure someone has finished, so she writes and voices her answer during that wait. Talk over her and she stops, and her history keeps only the part you heard. After a goodbye she stays a few seconds in case there is one more thing. A pause gets "Are you still there?" before anything hangs up.

**It speaks French.** The greeting ends with "pour le français, appuyez sur 9". Pressing 9, or saying "français", switches the call's speech recognition to Canadian French for the rest of the call, and the replies follow. Texts need no switch: Millie answers in the language they are written in.

**It knows the portfolio.** Once a day it reads the project list on jaybulb.com and keeps one line per project: what it does, the link, the price, and whether it is on the App Store. New projects show up on their own.

**Joshua can read along.** Every call has a private transcript page, signed with a secret so nobody can guess the link. It refreshes every five seconds while the call is live and stays up for a week. When an outbound call ends, the text he gets is about the goal: what was quoted, what was agreed, what is left for him.

Text threads are saved the same way, and every saved thread carries a little metadata (who, when, the first line), so one signed inbox page lists the whole week.

**It turns away spam.** Calls whose caller ID fails the phone network's STIR/SHAKEN check are rejected before anyone speaks. Joshua blocks a number by texting `block` and the number to Millie.

**It can't be run up.** The number is public, so each stranger gets 30 texts and 5 calls a day, a call stops at 20 turns, and only requests signed by Twilio get in.

## Going out

`/call/start` takes a number and a goal ("get my phone bill down") and dials. The goal rides along every turn and steers the reply. Silence loops back to listening instead of hanging up, so hold music is fine, and the AI can answer a phone menu by pressing keys. When a named human asks for Joshua's PIN, the call rings his cell; he verifies, hangs up, and the assistant picks the call back up where it left off. A goal can be swapped mid-call by writing it to KV. `/sms/start` sends a plain text. Both need a bearer secret only Joshua holds. Joshua can also start a call by texting Millie `call` followed by a number and the goal; only his own number is listened to for that, and the reply carries the live transcript link.

## Not built yet

No audio recording and no calendar booking. Threads live an hour and transcripts a week, but each caller has a short note, rewritten after every conversation and kept 30 days, so Millie knows a returning caller. It never holds secrets like PINs, and `forget me` erases it. Each is a small addition when someone needs it.

---

MIT License. Joshua Trommel, 2026.
