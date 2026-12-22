// Builds Millie as an ElevenLabs agent from src/prompts.ts, in the Bella voice.
// Prints the request by default. Sends it only with --create, using ELEVENLABS_API_KEY.
//   node scripts/elevenlabs-agent.mjs            print the request
//   ELEVENLABS_API_KEY=... node scripts/elevenlabs-agent.mjs --create
import { SYSTEM_PROMPT, CALL_RULES, FAMILY } from "../src/prompts.ts";

const BELLA = "hpp4J3VqNfWAUOO0d1Us"; // same voice as ELEVENLABS_VOICE in wrangler.toml

const known = Object.entries(FAMILY).map(([name, text]) => `- ${name}:${text}`).join("\n");

const body = {
  name: "Millie",
  conversation_config: {
    agent: {
      first_message: "Hi, you've reached Joshua's line. I'm Millie, his AI assistant. How can I help?",
      language: "en",
      prompt: { prompt: `${SYSTEM_PROMPT}${CALL_RULES}\n\nKnown callers (by their name in CONTACTS):\n${known}` },
    },
    tts: { voice_id: BELLA },
  },
};

if (!process.argv.includes("--create")) {
  console.log(JSON.stringify(body, null, 2));
  process.exit(0);
}

const key = process.env.ELEVENLABS_API_KEY;
if (!key) throw new Error("set ELEVENLABS_API_KEY to create the agent");
const res = await fetch("https://api.elevenlabs.io/v1/convai/agents/create", {
  method: "POST",
  headers: { "content-type": "application/json", "xi-api-key": key },
  body: JSON.stringify(body),
});
const text = await res.text();
if (!res.ok) throw new Error(`elevenlabs ${res.status}: ${text.slice(0, 200)}`);
console.log(text);
