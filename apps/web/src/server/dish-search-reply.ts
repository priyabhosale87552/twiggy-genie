import type { ServerToolActivity } from "./genie-agent.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function dishUnavailableReply(activities: readonly ServerToolActivity[]): string | null {
  const noMatch = [...activities].reverse().find((activity) => {
    if (activity.name !== "search_restaurants" || !isRecord(activity.input) || !isRecord(activity.output)) return false;
    return typeof activity.input.dishName === "string" &&
      activity.output.dishSearchStatus === "no_match" &&
      activity.output.hasNearMatches === false;
  });
  if (!noMatch || !isRecord(noMatch.input) || !isRecord(noMatch.output)) return null;
  const requestedName = noMatch.input.dishName;
  if (typeof requestedName !== "string") return null;

  const sameFamilySuggestions = typeof noMatch.output.message === "string" &&
    noMatch.output.message.toLocaleLowerCase().includes("same family");
  const suggestedNames = sameFamilySuggestions && Array.isArray(noMatch.output.suggestions)
    ? noMatch.output.suggestions.flatMap((suggestion) =>
        isRecord(suggestion) && typeof suggestion.name === "string" && typeof suggestion.price === "number" &&
          typeof suggestion.etaMinutes === "number"
          ? [`${suggestion.name} - Rs ${suggestion.price}, ${suggestion.etaMinutes} min ETA`]
          : [],
      ).slice(0, 3)
    : [];
  const family = ["biryani", "dosa", "pizza", "noodle", "rice", "chaat", "paneer", "dessert", "sweet"]
    .find((term) => requestedName.toLocaleLowerCase().includes(term));
  const menuNames = activities.flatMap((activity) => {
    if (activity.name !== "get_menu" || !isRecord(activity.output) || !Array.isArray(activity.output.dishes)) return [];
    return activity.output.dishes.flatMap((dish) =>
      isRecord(dish) && typeof dish.name === "string" && family &&
      dish.name.toLocaleLowerCase().includes(family) ? [dish.name] : [],
    );
  });
  const alternatives = [...new Set([...suggestedNames, ...menuNames])].slice(0, 3);
  return alternatives.length > 0
    ? `${requestedName} is not available here. Safe alternatives: ${alternatives.join(", ")}.`
    : `${requestedName} is not available here, and I couldn't find safe options from the same dish family.`;
}

export function explicitDishSearchTerm(message: string): string | null {
  const source = message.toLocaleLowerCase().trim();
  const hasCommand = /^(?:please\s+)?(?:order|get me|i want|add|mujhe)\s+/i.test(source);
  let query = source
    .replace(/^(?:please\s+)?(?:order|get me|i want|add|mujhe)\s+/i, "")
    .replace(/^(?:show(?: me)?|find|search for|recommend|suggest)\s+/i, "")
    .replace(/^\d+\s+/, "")
    .replace(/\s+for\s+(?:the\s+)?(?:office|team|family|me|two|three|four|five|\d+)(?:\s+people)?\b.*$/i, "")
    .replace(/\bchahiye\b.*$/i, "")
    .replace(/\b(?:please|for me|a|an|some)\b/g, " ")
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!query || /\b(?:something|anything|whatever|nice|good|kuch|bhi|accha|acha|lunch|dinner|breakfast)\b/.test(query)) return null;
  if (!hasCommand && !/\b(?:biryani|paneer|dosa|idli|vada|pav|bhature|chole|laddu|ladoo|jalebi|samosa|tikka|kebab|curry|rice|noodle|pasta|pizza|burger|sandwich|wrap|soup|salad|prawn|shrimp|fish|chicken|mutton|egg|dal|paratha|roti|naan|chaat)\b/.test(query)) return null;
  query = query.replace(/\b([a-z]{4,})ies\b/g, "$1y").replace(/\b([a-z]{4,})s\b/g, "$1");
  return query.length > 1 && query.length <= 100 ? query : null;
}

export function hasConcreteCatalogGoal(message: string): boolean {
  return /\b(?:veg|vegetarian|vegan|jain|eggetarian|non[- ]?veg|gluten[- ]?free|allerg(?:y|ic)|without|no peanuts?|no dairy|spicy|mild|hot|teekha|tikha|under|below|less than|up to|se kam|tak|ke andar|breakfast|brunch|lunch|dinner|snack|dessert|sweet|indian|chinese|italian|mexican|thai|korean|japanese|continental|north indian|south indian)\b/i.test(message);
}
