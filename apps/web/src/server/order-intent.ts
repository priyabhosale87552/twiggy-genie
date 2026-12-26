import type { DishChoice } from "./dish-choices";

export function shouldCompleteOrderRequest(text: string, unavailable: boolean): boolean {
  return !unavailable &&
    /^(?:please\s+)?(?:get me|order|add)\b/i.test(text.trim()) &&
    !/\b(?:something|anything|whatever|kuch|kuch bhi)\b/i.test(text) &&
    /\b(?:biryani|paneer|chicken|mutton|prawn|shrimp|fish|egg|laddu|ladoo|jalebi|samosa|dosa|idli|vada|pav|bhature|chole|tikka|kebab|curry|rice|noodle|pasta|pizza|burger|sandwich|wrap|soup|salad|paratha|roti|naan)\b/i.test(text);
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
