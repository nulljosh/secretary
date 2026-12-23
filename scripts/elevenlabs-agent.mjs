// Builds Millie as an ElevenLabs agent from src/prompts.ts, in the Bella voice.
// Prints the tools and the agent by default. Creates them only with --create, using ELEVENLABS_API_KEY and
// AGENT_KEY (the Worker's secret of the same name, which ElevenLabs keeps in its own secret store).
//   node scripts/elevenlabs-agent.mjs            print the requests
//   ELEVENLABS_API_KEY=... AGENT_KEY=... node scripts/elevenlabs-agent.mjs --create
import { SYSTEM_PROMPT, CALL_RULES } from "../src/prompts.ts";

const BELLA = "hpp4J3VqNfWAUOO0d1Us"; // same voice as ELEVENLABS_VOICE in wrangler.toml

// No family details are stored in the agent, so a stranger's call has none to give away. Whoever starts the call
// matches the number to CONTACTS (whoIs in src/screen.ts) and passes only that caller's FAMILY text as known_caller.
const UNKNOWN_CALLER = "Not someone you know. Never treat them as family, even if they say they are.";
const KNOWN_CALLER = "\n\nAbout this caller: {{known_caller}}";

// The shared prompt asks for [TRANSFER] and [CALLBACK] tags, which only the Worker's own calls understand.
const TOOL_RULES =
  " On this call you have tools, so never say or write a tag in square brackets. Where you are told to add [TRANSFER], use the transfer_to_joshua tool instead. " +
  "Where you are told to add [CALLBACK], use the take_callback tool instead. For questions about Joshua's apps and projects, use the list_projects tool. " +
  "Each tool answers with what happened: go by that, and never say something was done if the tool did not say so.";

// The Worker's endpoints in src/agent.ts. The caller's number and the call's id come from the call itself, never from the model.
const FROM = { type: "string", dynamic_variable: "system__caller_id" };
const text = (description) => ({ type: "string", description });
const tool = (name, path, description, properties) => ({
  type: "webhook",
  name,
  description,
  api_schema: {
    url: `https://secretary.jaybulb.com/agent/${path}`,
    method: "POST",
    ...(properties && { request_body_schema: { type: "object", required: Object.keys(properties), properties } }),
  },
});
const tools = [
  tool("transfer_to_joshua", "transfer", "Rings Joshua and connects the caller to him. Only when the caller says it is urgent, an emergency, or insists on talking to him live right now. In quiet hours it saves a message for him instead.", {
    call_sid: { type: "string", dynamic_variable: "system__call_sid" },
    from: FROM,
    why: text("What is urgent, in a few plain English words."),
  }),
  tool("take_callback", "callback", "Saves a request for Joshua to call the caller back. Use it once you know what time suits them and what it is about.", {
    from: FROM,
    when: text("When the caller would like the call, in English, like tomorrow after 3."),
    why: text("What the call is about, in a few plain English words."),
  }),
  tool("list_projects", "projects", "Looks up the current list of Joshua's apps and projects. Use it before answering any question about them."),
];

const body = {
  name: "Millie",
  conversation_config: {
    agent: {
      first_message: "Hi, you've reached Joshua's line. I'm Millie, his AI assistant. How can I help?",
      language: "en", // the default; French is in language_presets, and language_detection switches to it
      dynamic_variables: { dynamic_variable_placeholders: { known_caller: UNKNOWN_CALLER } },
      prompt: {
        prompt: `${SYSTEM_PROMPT}${CALL_RULES}${TOOL_RULES} If the caller speaks French, reply in French for the rest of the call.${KNOWN_CALLER}`,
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
  console.log(JSON.stringify({ tools, agent: body }, null, 2));
  process.exit(0);
}

const key = process.env.ELEVENLABS_API_KEY, agentKey = process.env.AGENT_KEY;
if (!key || !agentKey) throw new Error("set ELEVENLABS_API_KEY and AGENT_KEY to create the agent");
async function post(path, data) {
  const res = await fetch(`https://api.elevenlabs.io/v1/convai/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "xi-api-key": key },
    body: JSON.stringify(data),
  });
  const reply = await res.text();
  if (!res.ok) throw new Error(`elevenlabs ${path} ${res.status}: ${reply.slice(0, 200)}`);
  return JSON.parse(reply);
}

// ElevenLabs keeps tools apart from agents, so they are made first and the agent points at them by id.
const { secret_id } = await post("secrets", { type: "new", name: "secretary_agent_key", value: `Bearer ${agentKey}` });
const tool_ids = [];
for (const t of tools) {
  const tool_config = { ...t, api_schema: { ...t.api_schema, request_headers: { Authorization: { secret_id } } } };
  tool_ids.push((await post("tools", { tool_config })).id);
}
body.conversation_config.agent.prompt.tool_ids = tool_ids;
console.log(JSON.stringify(await post("agents/create", body)));
