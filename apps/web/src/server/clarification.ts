import { randomUUID } from "node:crypto";
import {
  createUIMessageStream,
  createUIMessageStreamResponse,
} from "ai";
import { isDevanagariText, normalizeHindiText } from "../lib/hindi-text";

const foodGoalPattern = /\b(?:biryani|paneer|chicken|mutton|prawn|shrimp|fish|seafood|egg|ande|mungfali|doodh|kaju|badam|laddu|ladoo|jalebi|samosa|idly|dosai|chole|chana|khana|dosa|idli|vada|rice|noodles|pasta|pizza|burger|sandwich|wrap|curry|tikka|kebab|soup|salad|dessert|cake|ice cream|breakfast|lunch|dinner|snack|drink|food|meal|indian|chinese|italian|mexican|thai|north indian|south indian|jain)\b/i;
const meaningfulPreferencePattern = /\b(?:spicy|spice|mild|hot|teekha|tikha|kam\s+teekha|light|healthy|veg|vegetarian|vegan|jain|eggetarian|nonveg|non[- ]veg|allergic|allergy|without|no peanuts?|no dairy|gluten[- ]free|indian|chinese|italian|mexican|thai|korean|japanese|continental|north\s+indian|south\s+indian|breakfast|brunch|lunch|dinner|snack|dessert|sweet|meetha|drink|beverage|\d+\s*(?:rupees?|rs\.?|₹)?\s*(?:under|below|less\s+than|up\s+to|upto|max(?:imum)?|se\s+kam|tak|ke\s+andar)|(?:under|below|less\s+than|up\s+to|upto|max(?:imum)?|se\s+kam|tak|ke\s+andar)\s*(?:₹|rs\.?|rupees?\s*)?\s*\d+)\b/i;
const contextualFollowUpPattern = /\b(?:make it|set it|change it|add|remove|another|same|double|triple|one more|two|three|four|five)\b/i;
const nonFoodRequestTerms = new Set([
  "order", "find", "get", "recommend", "suggest", "show", "serve", "want", "need", "looking", "for",
  "something", "anything", "whatever", "nice", "good", "great", "accha", "acha", "kuch", "bhi",
  "please", "now", "me", "a", "an", "some", "it", "this", "that", "make", "set", "change",
  "two", "three", "four", "five", "one", "under", "below", "less", "than", "at", "most",
]);
const namedRestaurantPattern =
  /\b(?:from|at)\s+((?:[A-Z0-9][\p{L}\p{N}'’&-]*)(?:\s+[A-Z0-9][\p{L}\p{N}'’&-]*){0,4})\b/u;

function hasConcreteFoodGoal(text: string): boolean {
  if (/\b(?:my usual|the usual|usual order|same as last time)\b/i.test(text)) {
    return true;
  }
  if (foodGoalPattern.test(text) || namedRestaurantPattern.test(text)) {
    return true;
  }
  const words = text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const actionIndex = words.findIndex((word) => ["order", "find", "get", "recommend", "suggest", "show", "serve", "want", "need"].includes(word));
  if (actionIndex >= 0 && words.slice(actionIndex + 1).some((word) =>
    !nonFoodRequestTerms.has(word) && !/^\d+$/.test(word),
  )) {
    return true;
  }
  if (words.length === 1 && !nonFoodRequestTerms.has(words[0]!)) {
    return true;
  }
  return meaningfulPreferencePattern.test(text);
}

export function clarificationForFoodRequest(
  message: string,
  history: readonly { role: "user" | "assistant"; content: string }[],
  alreadyAsked: boolean,
): string | null {
  const wasHindi = isDevanagariText(message);
  message = normalizeHindiText(message);
  history = history.map((entry) => ({ ...entry, content: normalizeHindiText(entry.content) }));
  if (hasConcreteFoodGoal(message)) {
    return null;
  }
  if (
    (contextualFollowUpPattern.test(message) || message.trim().split(/\s+/).length <= 4) &&
    history.at(-1)?.role === "assistant" &&
    /\?|\b(?:options|choices|choose|pick|which)\b/i.test(history.at(-1)?.content ?? "")
  ) {
    return null;
  }
  if (
    contextualFollowUpPattern.test(message) &&
    history.some((entry) => entry.role === "user" && hasConcreteFoodGoal(entry.content))
  ) {
    return null;
  }
  return alreadyAsked
    ? wasHindi ? "खोजने से पहले कृपया किसी डिश, खाने की किस्म या खास पसंद का नाम बताएं।" : "Please name a dish, cuisine, restaurant, or specific food goal before I search."
    : wasHindi ? "आप किस तरह का खाना या डिश लेना चाहेंगे?" : "What kind of food or dish are you in the mood for?";
}

export function clarificationStreamResponse(text: string): Response {
  const stream = createUIMessageStream({
    execute({ writer }) {
      const id = randomUUID();
      writer.write({ type: "text-start", id });
      writer.write({ type: "text-delta", id, delta: text });
      writer.write({ type: "text-end", id });
      writer.write({ type: "finish", finishReason: "stop" });
    },
  });
  return createUIMessageStreamResponse({ stream });
}
