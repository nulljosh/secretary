# Secretary Roadmap

Each line ships on its own, tested and deployed.

## Done

- [x] **Live calls app.** A Mac window that shows every call word by word (2026-12-15).


- [x] **Cut in.** Type in the Mac app and Millie says it on the live call (2026-12-15).
- [x] **Joshua's own calls.** Samantha, the weather, his messages and his list, locked behind a texted code (2026-12-15).

## Next: the phone controls a computer

Wants Joshua's decision first: which Mac, and how much it may do.

- [ ] **Commands.** The Mac app is already connected, so it can take a short fixed list while it's open (open an app, play or pause, volume, lock the screen). No daemon, off until switched on in the app, every command logged in the window.
- [ ] **Tasks.** Hand a spoken request to Claude Code on the M4, in one chosen folder. It reads the plan back and waits for a yes before it changes anything.
- [ ] **Proof.** Always a fresh texted code, even when the carrier vouches for the number. Family and strangers never get this.
- [ ] **Talk from the Mac.** A call button in the app that uses the microphone instead of a phone (Twilio Voice over WebRTC).

## Next

- [ ] **Fun ideas.** Local events lookup so "what should we do tonight" gets real suggestions.


## Next: gaps against ElevenLabs (checked 2026-12-15)

Reception.ai, their ready-made receptionist, is US$29 a month for 75 minutes, doesn't hold text conversations, and has no outbound errands that we found. The one to use is ElevenAgents (US$6 a month for 75 minutes, then US$0.08 a minute, plus the AI and the phone line). In this order:

- [ ] **Interruptible inbound calls.** Put an ElevenLabs agent on inbound calls so Millie answers faster and can be cut off.
  - Twilio keeps calling the Worker, which screens the caller and then hands over with their register-call. A native number import would take the texts too and skip blocks, daily caps and the spoof check.
  - Register-call has no transfer of its own, so prototype ringing Joshua through a tool that redirects the live Twilio call first.
  - Post-call webhook: summary text, transcript link, caller memory and the live feed, as `/voice/status` does today.
  - Before cutting over: keep recordings off, set retention to 7 days, and update the greeting and both privacy pages, which say ElevenLabs never gets a caller's words.
- [ ] **Calendar free/busy.** Build it here: fill the `status` key from his calendar so he never has to type it.
- [ ] **Voicemail detection** on outbound calls, from Twilio (under a cent a call).
- [ ] **Practice conversations.** Simulated callers that run before a deploy, including a difficult store.
- [ ] **Languages.** Switch by itself to whatever the caller speaks, once inbound is on ElevenLabs.

Outbound errands stay on Twilio: handing a call to Joshua for a PIN and taking it back isn't documented there.

## Ingested 2026-11-13
