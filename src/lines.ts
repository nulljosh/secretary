import { isApprovedOrder, openingLine } from "./prompts.ts";

// What an order call says first, and what it repeats if nobody answers. Empty for any other call.
export function orderLines(goal: string): string[] {
  if (!isApprovedOrder(goal)) return [];
  const first = openingLine(goal) ?? "Hi, this is Millie, Joshua's AI assistant. I'm calling to place an order for him.";
  return [first, "Hi, can you hear me? " + first.replace(/^(hi|hello)[,.!]?\s+/i, "").replace(/^./, (c) => c.toUpperCase())];
}

export const STILL_THERE = "Hello, are you still there?";
