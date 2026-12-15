// Helpers for the call transcript page: a signed link, cleaned dialogue and a plain HTML view.

export async function transcriptSig(secret: string, callSid: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(callSid));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

// Stands in for the other side picking up, since Millie speaks first on order calls. Never shown.
export const PICKED_UP = "(picked up)";

// Control tokens the model emits for the phone bridge. Callers must never see them.
const CONTROL = /\[(?:WAIT|TRANSFER|PRESS [\d*#]+|CALLBACK:[^\]]*)\]/g;
// A leading note such as "(Joshua joined, verified, and left.) Thanks, I'm back."
const NOTE = /^\s*\([^)]*\)\s*/;

export function cleanTranscript(history: { role: string; content: string }[]): { who: "them" | "millie"; text: string }[] {
  const out: { who: "them" | "millie"; text: string }[] = [];
  for (const { role, content } of history) {
    if (role === "user") {
      const text = content.trim();
      if (text && text !== PICKED_UP) out.push({ who: "them", text });
    } else if (role === "assistant") {
      const text = content.replace(CONTROL, "").replace(NOTE, "").replace(/[ \t]{2,}/g, " ").trim();
      if (text) out.push({ who: "millie", text });
    }
  }
  return out;
}

// A fixed summary when the other side never answered Millie's ask, so the AI can't invent a reply.
// Millie's first real line is her ask; anything "them" says before it is a greeting or a recording.
export function noReplySummary(history: { role: string; content: string }[]): string | null {
  const lines = cleanTranscript(history);
  const ask = lines.findIndex((l) => l.who === "millie");
  if (ask < 0) return "No one answered, only a recording or hold. Nothing was ordered or confirmed.";
  if (!lines.slice(ask + 1).some((l) => l.who === "them"))
    return "They picked up, but the call ended before they answered Millie. Nothing was ordered or confirmed.";
  // Order calls open with the ask, so a recording can come after it. Lines she only held or pressed a key for aren't answers.
  if (history[0]?.content === PICKED_UP) {
    const answered = history.some((m, i) => m.role === "user" && m.content !== PICKED_UP && !/^\s*\[(?:WAIT|PRESS [\d*#]+)\]\s*$/.test(history[i + 1]?.content ?? ""));
    if (!answered) return "No one answered, only a recording or hold. Nothing was ordered or confirmed.";
  }
  return null;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const CSS = `:root {
  --bg: #fafafa; --fg: #1c1c1e; --muted: #6e6e73; --them: #ececf0; --millie: #dfe9f5;
}
@media (prefers-color-scheme: dark) {
  :root { --bg: #111112; --fg: #f2f2f4; --muted: #9a9aa0; --them: #2a2a2e; --millie: #1f2d3d; }
}
body { margin: 0; background: var(--bg); color: var(--fg); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; font-size: 16px; line-height: 1.45; }
main { max-width: 640px; margin: 0 auto; padding: 16px; }
h1 { font-size: 20px; font-weight: 600; margin: 8px 0 4px; }
.live, .empty { color: var(--muted); font-size: 14px; margin: 0 0 16px; }
.line { margin: 0 0 12px; padding: 10px 12px; border-radius: 12px; background: var(--them); }
.line.millie { background: var(--millie); }
.who { display: block; font-size: 13px; font-weight: 600; color: var(--muted); margin-bottom: 2px; }
a.line { display: block; color: inherit; text-decoration: none; }
.text { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }`;

export function renderTranscript(history: { role: string; content: string }[], opts: { title: string; live: boolean }): string {
  const lines = cleanTranscript(history).map(
    ({ who, text }) =>
      `<div class="line ${who}"><span class="who">${who === "them" ? "Them" : "Millie"}</span><p class="text">${esc(text)}</p></div>`,
  );
  const body = lines.length ? lines.join("\n") : `<p class="empty">No messages yet.</p>`;
  return page(opts.title, body, opts.live);
}

// The inbox: one row per call or text thread from the last week, newest first, each linking to its transcript.
export type InboxItem = { href: string; who: string; kind: string; at: number; line: string };
export function renderInbox(items: InboxItem[]): string {
  const rows = [...items].sort((a, b) => b.at - a.at).map(
    (i) =>
      `<a class="line" href="${esc(i.href)}"><span class="who">${esc(i.kind)} ${esc(i.who)}, ${new Date(i.at).toLocaleString("en-CA", { timeZone: "America/Vancouver", dateStyle: "medium", timeStyle: "short" })}</span><p class="text">${esc(i.line || "Nothing said")}</p></a>`,
  );
  return page("Inbox", rows.length ? rows.join("\n") : `<p class="empty">Nothing in the last week.</p>`, false);
}

function page(title: string, body: string, live: boolean): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
${live ? `<meta http-equiv="refresh" content="5">\n` : ""}<title>${esc(title)}</title>
<style>
${CSS}
</style>
</head>
<body>
<main>
<h1>${esc(title)}</h1>
${live ? `<p class="live">Live, refreshes every 5 seconds</p>\n` : ""}${body}
</main>
</body>
</html>
`;
}
