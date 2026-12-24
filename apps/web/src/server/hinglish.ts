import { isDevanagariText, normalizeHindiText } from "../lib/hindi-text";

const hinglishSignals = /\b(?:mujhe|chahiye|haan|haa|nahi|nahin|kuch|accha|acha|bhi|theek|kar\s+do|rehne\s+do|se\s+kam|ke\s+andar|baad\s+mein)\b/i;
const quantityValues: Readonly<Record<string, number>> = {
  do: 2,
  teen: 3,
  two: 2,
  three: 3,
  ek: 1,
  char: 4,
  paanch: 5,
};

export function isHinglish(text: string): boolean {
  return hinglishSignals.test(text);
}

export function replyStyleInstruction(text: string): string {
  if (isDevanagariText(text)) {
    return "Reply in Hindi using Devanagari script, matching the user's language. Keep catalog dish and restaurant names exactly as tools return them. Preserve all safety, confirmation, and tool-use rules.";
  }
  return isHinglish(text)
    ? "Reply in Roman-script Hinglish, matching the user's Hindi-English mix. Keep catalog dish and restaurant names exactly as tools return them. Preserve all safety, confirmation, and tool-use rules."
    : "Reply in English. Keep catalog dish and restaurant names exactly as tools return them. Preserve all safety, confirmation, and tool-use rules.";
}

export function extractRequestedQuantity(text: string): number | null {
  const normalized = normalizeHindiText(text).toLocaleLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  const patterns = [
    /\b(?:quantity|qty|mujhe|make it|set it|order)\s+(ek|do|teen|char|paanch|two|three|four|five|\d{1,2})\b/i,
    /^(?:(?:mujhe|please)\s+)?(ek|do|teen|char|paanch|two|three|four|five|\d{1,2})\s+(?!it\b|this\b|that\b)[\p{L}]+/iu,
    /\b(ek|do|teen|char|paanch|two|three|four|five|\d{1,2})\s+(?:plates?|portions?|servings?|pieces?|items?|orders?|dosa|idli|idly|samosas?|laddus?|ladoos?|rotis?|naans?)\b/i,
  ];
  const token = patterns.map((pattern) => pattern.exec(normalized)?.[1]).find(Boolean) ??
    (/\bkar\s+do$/.test(normalized) ? null : /\b(do|teen|two|three|\d{1,2})$/.exec(normalized)?.[1]);
  if (!token) return null;
  const quantity = quantityValues[token.toLocaleLowerCase()] ?? Number(token);
  return Number.isInteger(quantity) && quantity > 0 ? quantity : null;
}
