import { isApprovedOrder, openingLine } from "./prompts.ts";

// What an order call says first, and what it repeats if nobody answers. Empty for any other call.
export function orderLines(goal: string): string[] {
  if (!isApprovedOrder(goal)) return [];
  const first = openingLine(goal) ?? "Hi, this is Millie, Joshua's AI assistant. I'm calling to place an order for him.";
  return [first, "Hi, can you hear me? " + first.replace(/^(hi|hello)[,.!]?\s+/i, "").replace(/^./, (c) => c.toUpperCase())];
}

export const STILL_THERE = "Hello, are you still there?";

export function isGoodbye(reply: string) {
  return /goodbye|good bye|au revoir/i.test(reply);
}

// They are wrapping up: a bye, or "no, that's all".
export const isBye = (said: string) =>
  /\b(good ?bye|bye|au revoir|bonne journ[ée]e|good night|take care|talk to you later|see you|have a (good|great|nice) (one|day|night|evening|weekend))\b/i.test(said) ||
  /\b(that's|that is|that'll be|that will be) (it|all|everything)(?=\s*($|[.,!?]|thank|bye|for (now|today)|from me|i need))/i.test(said) ||
  /\b(nothing else|i'm (all )?(good|set|done)|c'est tout)(?=\s*($|[.,!?]|thank|bye|for (now|today)|merci))/i.test(said);

// After her goodbye, "okay thanks, you too" needs no more than a goodbye back.
const POLITE = new Set("ok okay alright all right thanks thank you too so much very great perfect cool awesome yeah yep yes sure sounds good no problem welcome you're cheers merci".split(" "));
export const onlyPolite = (said: string) => said.toLowerCase().replace(/[^\p{L}' ]/gu, " ").split(/\s+/).filter(Boolean).every((w) => POLITE.has(w));
