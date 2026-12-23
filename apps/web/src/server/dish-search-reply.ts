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
  const suggestions = sameFamilySuggestions && Array.isArray(noMatch.output.suggestions)
    ? noMatch.output.suggestions.flatMap((suggestion) => {
        if (!isRecord(suggestion) || typeof suggestion.name !== "string" ||
            typeof suggestion.price !== "number" || typeof suggestion.etaMinutes !== "number") return [];
        return [`${suggestion.name} — ₹${suggestion.price}, ${suggestion.etaMinutes} min ETA`];
      }).slice(0, 3)
    : [];
  return suggestions.length > 0
    ? `${requestedName} isn't available in your city. Safe same-family options: ${suggestions.join("; ")}.`
    : `${requestedName} isn't available in your city, and I couldn't find safe options from the same dish family.`;
}
