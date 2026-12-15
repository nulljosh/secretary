import type { Env } from "./index.ts";
import { timed } from "./ai.ts";

// Millie's voice: text in, TwiML out.
export function xmlEscape(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function polly(text: string) {
  return `<Say voice="Polly.Joanna-Neural">${xmlEscape(text)}</Say>`;
}

// ElevenLabs voice when it has credit, cached by text so the greeting and other fixed lines are paid for once.
// Twilio fetches the mp3 from /audio/<id>. Any failure (out of credit, slow) falls back to Polly.
// fresh: a line she just made up, so don't spend 200 ms checking whether it's already recorded.
export async function speak(env: Env, origin: string, text: string, fresh = false) {
  if (env.ELEVENLABS_API_KEY) {
    try {
      const hash = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(env.ELEVENLABS_VOICE + text));
      const id = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
      if (fresh || !(await env.CONVOS.get(`audio:${id}`, "arrayBuffer"))) {
        const res = await timed("voice", fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${env.ELEVENLABS_VOICE}?output_format=mp3_22050_32`,
          {
            method: "POST",
            headers: { "content-type": "application/json", "xi-api-key": env.ELEVENLABS_API_KEY },
            body: JSON.stringify({ text, model_id: "eleven_flash_v2_5" }),
            signal: AbortSignal.timeout(5000),
          }
        ));
        if (!res.ok) throw new Error(`elevenlabs ${res.status}: ${(await res.text()).slice(0, 200)}`);
        const mp3 = await timed("voice body", res.arrayBuffer());
        await timed("voice save", env.CONVOS.put(`audio:${id}`, mp3, { expirationTtl: 86400 * 7 }));
      }
      return `<Play>${origin}/audio/${id}</Play>`;
    } catch (e) {
      console.log("elevenlabs failed:", String(e));
    }
  }
  return polly(text);
}

// Outbound replies are spoken, and a long one takes longer to voice than Twilio waits (the call dies with
// "application error"). Keep whole sentences up to ~280 characters; replies with tags are left alone.
export function spokenCap(reply: string, max = 280): string {
  const flat = reply.replace(/\s+/g, " ").trim();
  if (flat.length <= max || flat.includes("[")) return flat;
  const sentences = flat.match(/[^.!?]+[.!?]+["')]*\s*/g) ?? [flat];
  let out = "";
  for (const x of sentences) {
    if (out && (out + x).length > max) break;
    out += x;
  }
  return out.trim().slice(0, max + 120);
}
