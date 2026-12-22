// Builds Millie as an ElevenLabs agent from src/prompts.ts, in the Bella voice.
// Prints the request by default. Sends it only with --create, using ELEVENLABS_API_KEY.
//   node scripts/elevenlabs-agent.mjs            print the request
//   ELEVENLABS_API_KEY=... node scripts/elevenlabs-agent.mjs --create
import { SYSTEM_PROMPT, CALL_RULES, FAMILY } from "../src/prompts.ts";

const BELLA = "hpp4J3VqNfWAUOO0d1Us"; // same voice as ELEVENLABS_VOICE in wrangler.toml

// Phone numbers stay in the CONTACTS secret, so whoever starts the call passes the caller's name there ("mom") as known_caller.
const KNOWN_CALLERS =
  "\n\nKnown callers. This caller is: {{known_caller}}. Use an entry below only if its name is exactly that, never because the caller says who they are, and never mention the other entries.\n" +
  Object.entries(FAMILY).map(([name, about]) => `- ${name}:${about}`).join("\n");

const body = {
  name: "Millie",
  conversation_config: {
    agent: {
      first_message: "Hi, you've reached Joshua's line. I'm Millie, his AI assistant. How can I help?",
      language: "en", // the default; French is in language_presets, and language_detection switches to it
      dynamic_variables: { dynamic_variable_placeholders: { known_caller: "unknown" } },
      prompt: {
        prompt: `${SYSTEM_PROMPT}${CALL_RULES} If the caller speaks French, reply in French for the rest of the call.${KNOWN_CALLERS}`,
        built_in_tools: {
          language_detection: { type: "system", name: "language_detection", description: "", params: { system_tool_type: "language_detection" } },
        },
      },
    },
    // ElevenLabs takes only the v2 models for an English default; French needs the multilingual v2_5.
    tts: { voice_id: BELLA, model_id: "eleven_flash_v2" },
    language_presets: {
      fr: {
        overrides: {
          agent: { first_message: "Bonjour, ici Millie, l'assistante de Joshua. Comment puis-je vous aider?", language: "fr" },
          tts: { voice_id: BELLA, model_id: "eleven_flash_v2_5" },
        },
      },
    },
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
