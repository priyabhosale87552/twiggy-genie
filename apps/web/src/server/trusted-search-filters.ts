import { normalizeHindiText } from "../lib/hindi-text";
import { explicitDishSearchTerm } from "./dish-search-reply";
import { extractBudgetLimit, extractMinimumSpiceLevel } from "./request-budget";

export interface TrustedSearchFilters {
  dishName?: string;
  cuisine?: string;
  veg?: boolean;
  minPrice?: number;
  maxPrice?: number;
  minRating?: number;
  maxEtaMinutes?: number;
  minSpiceLevel?: number;
  maxSpiceLevel?: number;
}

const cuisines = [
  "North Indian", "South Indian", "Indian", "Chinese", "Italian", "Mexican",
  "Thai", "Korean", "Japanese", "Continental",
] as const;

function constraintsFromMessage(original: string): TrustedSearchFilters {
  const text = normalizeHindiText(original).toLocaleLowerCase();
  const result: TrustedSearchFilters = {};
  const dishName = explicitDishSearchTerm(text);
  if (dishName) result.dishName = dishName;
  const cuisine = cuisines.find((name) =>
    new RegExp(`\\b${name.toLocaleLowerCase().replaceAll(" ", "\\s+")}\\b`, "i").test(text),
  );
  if (cuisine) result.cuisine = cuisine;
  if (/\b(?:veg|vegetarian|vegan|jain)\b/i.test(text)) result.veg = true;

  const budget = extractBudgetLimit(text);
  if (budget !== undefined) result.maxPrice = budget;
  const priceFloor = text.match(/\b(?:at least|above|over|minimum|min)\s*(?:₹|rs\.?|inr)?\s*(\d{1,6})\s*(?!stars?|rating)\b/i);
  if (priceFloor) result.minPrice = Number(priceFloor[1]);
  const minimumSpice = extractMinimumSpiceLevel(text);
  if (minimumSpice !== undefined) result.minSpiceLevel = minimumSpice;
  if (/\b(?:mild|less spicy|not spicy|kam teekha|kam tikha)\b/i.test(text)) result.maxSpiceLevel = 2;

  const ratingMatch = text.match(/\b(?:rating|rated|stars?)\s*(?:at least|above|over|of|>=|>|:)?\s*(\d(?:\.\d)?)\b/i)
    ?? text.match(/\b(\d(?:\.\d)?)\s*(?:stars?|rating)\b/i)
    ?? text.match(/\b(?:at least|above|over|minimum|min)\s*(\d(?:\.\d)?)\s*(?:stars?|rating)\b/i);
  if (ratingMatch) {
    const rating = Number(ratingMatch[1]);
    if (rating >= 0 && rating <= 5) result.minRating = rating;
  }
  const etaMatch = text.match(/\b(?:within|under|up to|arrive in|arrives in|eta(?: of)?)\s*(\d{1,3})\s*(?:minutes?|mins?)\b/i)
    ?? text.match(/\b(\d{1,3})\s*(?:minutes?|mins?)\s*(?:mein)?\b/i);
  if (etaMatch) result.maxEtaMinutes = Number(etaMatch[1]);
  return result;
}

export function trustedSearchFiltersFromUserMessages(
  messages: readonly { role: string; content: string }[],
): TrustedSearchFilters {
  const userMessages = messages.filter((message) => message.role === "user");
  const all = userMessages.map((message) => constraintsFromMessage(message.content));
  const result: TrustedSearchFilters = {};
  for (const filters of all) {
    if (filters.cuisine) result.cuisine = filters.cuisine;
    if (filters.veg !== undefined) result.veg = filters.veg;
    if (filters.maxPrice !== undefined) result.maxPrice = Math.min(result.maxPrice ?? Infinity, filters.maxPrice);
    if (filters.minPrice !== undefined) result.minPrice = Math.max(result.minPrice ?? 0, filters.minPrice);
    if (filters.minRating !== undefined) result.minRating = Math.max(result.minRating ?? 0, filters.minRating);
    if (filters.maxEtaMinutes !== undefined) result.maxEtaMinutes = Math.min(result.maxEtaMinutes ?? Infinity, filters.maxEtaMinutes);
    if (filters.minSpiceLevel !== undefined) result.minSpiceLevel = Math.max(result.minSpiceLevel ?? 0, filters.minSpiceLevel);
    if (filters.maxSpiceLevel !== undefined) result.maxSpiceLevel = Math.min(result.maxSpiceLevel ?? 5, filters.maxSpiceLevel);
  }
  // A dish name is a turn-specific search target. Carrying the last named dish
  // through a later vague request makes old choices look like fresh results.
  const currentDishName = all.at(-1)?.dishName;
  if (currentDishName) result.dishName = currentDishName;
  return result;
}

export function sanitizeModelSearchFilters(
  modelInput: Record<string, unknown>,
  trusted: TrustedSearchFilters,
): { filters: Record<string, unknown>; dropped: string[] } {
  const filters: Record<string, unknown> = {};
  const dropped: string[] = [];
  for (const key of ["dishName", "cuisine", "veg", "minPrice", "maxPrice", "minRating", "maxEtaMinutes", "minSpiceLevel", "maxSpiceLevel"] as const) {
    const value = trusted[key];
    if (value !== undefined) filters[key] = value;
    const modelValue = modelInput[key];
    if (modelValue !== undefined && modelValue !== null && modelValue !== "" && value === undefined) dropped.push(key);
  }
  return { filters, dropped };
}
