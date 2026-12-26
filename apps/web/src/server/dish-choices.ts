export interface DishChoice {
  position: number;
  dishId: string;
  restaurantId: string;
  restaurantName: string;
  name: string;
  price: number;
  etaMinutes?: number;
  spiceLevel?: number;
}

export interface ChoiceMessage {
  toolActivity: readonly { name: string; output: unknown }[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fromCandidate(value: unknown, restaurant?: Record<string, unknown>): Omit<DishChoice, "position"> | null {
  if (!isRecord(value)) return null;
  const dishId = value.dishId ?? value.id;
  const restaurantId = value.restaurantId ?? restaurant?.id;
  const restaurantName = value.restaurantName ?? restaurant?.name;
  if (typeof dishId !== "string" || typeof restaurantId !== "string" ||
      typeof restaurantName !== "string" || typeof value.name !== "string" ||
      typeof value.price !== "number" || !Number.isFinite(value.price)) return null;
  const spiceLevel = value.spiceLevel ?? value.spice_level;
  const etaMinutes = value.etaMinutes ?? value.eta_minutes;
  return {
    dishId, restaurantId, restaurantName, name: value.name, price: value.price,
    ...(typeof etaMinutes === "number" && Number.isFinite(etaMinutes) ? { etaMinutes } : {}),
    ...(typeof spiceLevel === "number" ? { spiceLevel } : {}),
  };
}

export function buildDishChoices(
  activities: readonly { name: string; output: unknown }[],
): DishChoice[] {
  const choices: Omit<DishChoice, "position">[] = [];
  const restaurantEta = new Map<string, number>();
  for (const activity of activities) {
    if (activity.name !== "search_restaurants" || !isRecord(activity.output) || !Array.isArray(activity.output.restaurants)) continue;
    for (const restaurant of activity.output.restaurants) {
      if (isRecord(restaurant) && typeof restaurant.id === "string" &&
          typeof restaurant.eta_minutes === "number" && Number.isFinite(restaurant.eta_minutes)) {
        restaurantEta.set(restaurant.id, restaurant.eta_minutes);
      }
    }
  }
  for (const activity of activities) {
    if (isRecord(activity.output) && activity.output.error) continue;
    if (activity.name === "get_menu" && isRecord(activity.output)) {
      const restaurant = isRecord(activity.output.restaurant) ? activity.output.restaurant : undefined;
      if (Array.isArray(activity.output.dishes)) {
        for (const item of activity.output.dishes) {
          const choice = fromCandidate(item, restaurant);
          if (choice) choices.push({
            ...choice,
            ...(choice.etaMinutes === undefined && restaurantEta.has(choice.restaurantId)
              ? { etaMinutes: restaurantEta.get(choice.restaurantId)! }
              : {}),
          });
        }
      }
    } else if (activity.name === "search_restaurants" && isRecord(activity.output)) {
      for (const key of ["matchingDishes", "suggestions"]) {
        const list = activity.output[key];
        if (Array.isArray(list)) {
          for (const item of list) {
            const choice = fromCandidate(item);
            if (choice) choices.push(choice);
          }
        }
      }
    }
  }
  const unique = [...new Map(choices.map((choice) => [choice.dishId, choice])).values()]
    .sort((left, right) => left.price - right.price ||
      (left.etaMinutes ?? Number.POSITIVE_INFINITY) - (right.etaMinutes ?? Number.POSITIVE_INFINITY) ||
      left.name.localeCompare(right.name));
  return unique.map((choice, index) => ({ ...choice, position: index + 1 }));
}

export function lastDishChoices(messages: readonly ChoiceMessage[]): DishChoice[] {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const saved = messages[index]!.toolActivity.findLast((activity) => activity.name === "dish_choices");
    if (saved && isRecord(saved.output) && Array.isArray(saved.output.choices)) {
      return saved.output.choices.filter((item): item is DishChoice =>
        isRecord(item) && Number.isInteger(item.position) && typeof item.dishId === "string" &&
        typeof item.restaurantId === "string" && typeof item.restaurantName === "string" &&
        typeof item.name === "string" && typeof item.price === "number" &&
        (item.etaMinutes === undefined || typeof item.etaMinutes === "number") &&
        (item.spiceLevel === undefined || typeof item.spiceLevel === "number"),
      );
    }
  }
  return [];
}

export type DishChoiceResolution =
  | { status: "not_a_choice" }
  | { status: "ask_again" }
  | { status: "selected"; choices: DishChoice[] };

export function resolveDishChoice(message: string, choices: readonly DishChoice[]): DishChoiceResolution {
  if (choices.length === 0) return { status: "not_a_choice" };
  const text = message.trim().toLocaleLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  const normalizedName = (value: string) => value.trim().toLocaleLowerCase()
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const pastedLine = normalizedName(message);
  const namedChoices = choices.filter((choice) => {
    const name = normalizedName(choice.name);
    return pastedLine === name || pastedLine.startsWith(`${name} `) ||
      pastedLine.startsWith(`${choice.position} ${name} `);
  });
  if (namedChoices.length === 1) return { status: "selected", choices: namedChoices };
  if (namedChoices.length > 1) return { status: "ask_again" };
  let positions: number[] | null = null;
  if (/^\d+(?:\s*(?:,|&|and|aur)\s*\d+)*[.!]?$/i.test(text)) {
    positions = (text.match(/\d+/g) ?? []).map(Number);
  } else if (/^(?:option|choice)\s+(\d+)[.!]?$/i.test(text)) {
    positions = [Number(text.match(/\d+/)?.[0])];
  } else if (/^(?:the\s+)?(?:first|1st|pehla|pehli)(?:\s+(?:one|option|wala|wali))?[.!]?$/i.test(text)) {
    positions = [1];
  } else if (/^(?:the\s+)?(?:second|2nd|dusra|doosra|dusri|doosri)(?:\s+(?:one|option|wala|wali))?[.!]?$/i.test(text)) {
    positions = [2];
  } else if (/^(?:the\s+)?(?:third|3rd|teesra|teesri)(?:\s+(?:one|option|wala|wali))?[.!]?$/i.test(text)) {
    positions = [3];
  } else if (/^(?:(?:the\s+)?(?:cheaper|cheapest)\s+(?:one)?|(?:sabse\s+)?(?:sasta|sasti)\s+(?:one|wala|wali))[.!]?$/i.test(text)) {
    const cheapest = Math.min(...choices.map((choice) => choice.price));
    const lowest = choices.filter((choice) => choice.price === cheapest);
    return lowest.length === 1 ? { status: "selected", choices: lowest } : { status: "ask_again" };
  }
  if (positions === null) {
    return /^\d[\d\s,&.!]*$/.test(text) || /\b(?:option|number|numbered|choice|first|second|third|fourth|fifth|pehla|pehli|dusra|doosra|dusri|doosri|teesra|teesri|sasta|sasti|cheaper|cheapest)\b/.test(text)
      ? { status: "ask_again" }
      : { status: "not_a_choice" };
  }
  const selected = positions.map((position) => choices.find((choice) => choice.position === position));
  if (selected.some((choice) => !choice) || new Set(positions).size !== positions.length) {
    return { status: "ask_again" };
  }
  return { status: "selected", choices: selected as DishChoice[] };
}
