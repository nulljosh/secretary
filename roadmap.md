# Secretary Roadmap

Each line ships on its own, tested and deployed.

## Done


## Next

- [ ] **Calendar free/busy.** Fill the `status` key from his calendar so he never has to type it.
- [ ] **Fun ideas.** Local events lookup so "what should we do tonight" gets real suggestions.


## Next: move calls to ElevenLabs Agents (weekend of 2026-10-31)

Goal: callers get ElevenLabs' streaming voice agent (fast, interruptible), and Secretary keeps texts, forwards, summaries and outbound.

- [ ] **Minutes.** Starter refills on 2026-11-02 to 75 call minutes a month; build and test after that instead of upgrading.
- [ ] **Agent.** Create a Millie agent in ElevenLabs: prompt and known callers from `src/prompts.ts`, Bella voice, English and French.
- [ ] **Number.** Import +1 604 262 1424 into ElevenLabs through its native Twilio integration so inbound calls go to the agent. Texts stay on the Worker's `/sms`.
- [ ] **Post-call webhook.** ElevenLabs posts the transcript to a new `/el/postcall` on the Worker, which texts Joshua the summary, saves the transcript link and updates caller memory, as `/voice/status` does today.
- [ ] **Tools.** Agent tools that call the Worker: transfer to Joshua when urgent (respecting quiet hours), take a callback, look up the project list.
- [ ] **Outbound.** Point `call <number> <goal>` at the ElevenLabs outbound call API, with the goal as a dynamic variable.
- [ ] **Cut over.** Keep the Twilio `/voice` path as a fallback until ElevenLabs has handled a week of real calls, then delete it.

## Ingested 2026-11-13
- [x] Footer should not have Hermes listed, but it should have a GitHub link.
- [ ] Needs a better icon.
- [ ] Landing page should have screenshots, not just Greek god busts.
