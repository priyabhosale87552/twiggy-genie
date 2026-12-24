import { normalizeHindiText } from "./hindi-text.js";

const spellingVariants: Readonly<Record<string, string>> = {
  kadai: "kadai",
  kadhai: "kadai",
  kadahi: "kadai",
  karahi: "kadai",
  paner: "paneer",
  panir: "paneer",
  biryani: "biryani",
  biriyani: "biryani",
  briyani: "biryani",
  tika: "tikka",
  masala: "masala",
  masaala: "masala",
  idly: "idli",
  dosai: "dosa",
  dhosa: "dosa",
  jilebi: "jalebi",
  ladoo: "laddu",
  laddoo: "laddu",
  ladu: "laddu",
  lado: "laddu",
  samoosa: "samosa",
  chhole: "chole",
  chana: "chole",
  bhatura: "bhature",
  poori: "puri",
};

export const MAX_NEAR_DISH_NAME_DISTANCE = 2;

export function normalizeDishName(value: string): string {
  return normalizeHindiText(value)
    .replace(/\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/g, " ")
    .replace(/\b(?:special|regular|large|combo|order|chahiye|kar\s+do)\b/g, " ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase()
    .replace(/\b(?:gol\s*gappe|golgappa)\b/g, "pani puri")
    .replace(/([a-z])\1+/g, "$1")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => spellingVariants[token] ?? token)
    .join(" ");
}

function editDistanceWithin(left: string, right: string, limit: number): number | null {
  if (Math.abs(left.length - right.length) > limit) return null;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);

  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = [leftIndex];
    let rowMinimum = leftIndex;
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      const substitutionCost = left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1;
      const distance = Math.min(
        previous[rightIndex] + 1,
        current[rightIndex - 1] + 1,
        previous[rightIndex - 1] + substitutionCost,
      );
      current.push(distance);
      rowMinimum = Math.min(rowMinimum, distance);
    }
    if (rowMinimum > limit) return null;
    previous = current;
  }

  return previous[right.length] <= limit ? previous[right.length] : null;
}

export function dishNameMatchDistance(query: string, dishName: string): number | null {
  const queryTokens = normalizeDishName(query).split(" ").filter(Boolean);
  const dishTokens = normalizeDishName(dishName).split(" ").filter(Boolean);
  if (queryTokens.length === 0 || queryTokens.length > dishTokens.length) return null;

  let bestDistance: number | null = null;
  for (let start = 0; start <= dishTokens.length - queryTokens.length; start += 1) {
    let totalDistance = 0;
    for (let index = 0; index < queryTokens.length; index += 1) {
      const distance = editDistanceWithin(
        queryTokens[index],
        dishTokens[start + index],
        MAX_NEAR_DISH_NAME_DISTANCE,
      );
      if (distance === null) {
        totalDistance = MAX_NEAR_DISH_NAME_DISTANCE + 1;
        break;
      }
      totalDistance += distance;
    }
    if (
      totalDistance <= MAX_NEAR_DISH_NAME_DISTANCE &&
      (bestDistance === null || totalDistance < bestDistance)
    ) {
      bestDistance = totalDistance;
    }
  }
  return bestDistance;
}

export function dishNameEditDistance(left: string, right: string): number {
  const normalizedLeft = normalizeDishName(left);
  const normalizedRight = normalizeDishName(right);
  const previous = Array.from({ length: normalizedRight.length + 1 }, (_, index) => index);

  for (let leftIndex = 1; leftIndex <= normalizedLeft.length; leftIndex += 1) {
    let diagonal = previous[0];
    previous[0] = leftIndex;
    for (let rightIndex = 1; rightIndex <= normalizedRight.length; rightIndex += 1) {
      const above = previous[rightIndex];
      previous[rightIndex] = Math.min(
        previous[rightIndex] + 1,
        previous[rightIndex - 1] + 1,
        diagonal + (normalizedLeft[leftIndex - 1] === normalizedRight[rightIndex - 1] ? 0 : 1),
      );
      diagonal = above;
    }
  }

  return previous[normalizedRight.length];
}
