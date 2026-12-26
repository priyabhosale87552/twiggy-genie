import type { DishChoice } from "./dish-choices.js";

export function shouldCompleteOrderRequest(text: string, unavailable: boolean): boolean {
  return !unavailable &&
    /^(?:please\s+)?(?:get me|order|add)\b/i.test(text.trim()) &&
    !/\b(?:something|anything|whatever|kuch|kuch bhi)\b/i.test(text);
}

export function selectOrderCandidate(text: string, choices: readonly DishChoice[]): DishChoice | null {
  if (choices.length === 0) return null;
  if (/\b(?:light|mild|less spicy)\b/i.test(text)) {
    return [...choices].sort((left, right) =>
      (left.spiceLevel ?? 3) - (right.spiceLevel ?? 3) || left.price - right.price
    )[0] ?? null;
  }
  return choices[0] ?? null;
}
