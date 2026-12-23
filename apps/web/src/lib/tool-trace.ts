export interface ToolTraceSummaryInput {
  name: string;
  state: string;
  input?: unknown;
  output?: unknown;
  error?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(value: unknown, key: string): string | null {
  if (!isRecord(value) || typeof value[key] !== "string") return null;
  return value[key] as string;
}

function numberField(value: unknown, key: string): number | null {
  if (!isRecord(value) || typeof value[key] !== "number" || !Number.isFinite(value[key])) return null;
  return value[key] as number;
}

function resultError(value: unknown): string | null {
  const error = stringField(value, "error");
  return error?.trim() || null;
}

function outputCart(value: unknown): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  return isRecord(value.cart) ? value.cart : value;
}

function titleFor(name: string): string {
  const words = name.replaceAll("_", " ").trim();
  return words ? words[0]!.toLocaleUpperCase() + words.slice(1) : "Tool";
}

const money = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

export function toolTraceState(state: string, output?: unknown, error?: string): "Running" | "Done" | "Failed" {
  if (state === "output-error" || Boolean(error) || resultError(output)) return "Failed";
  return state === "output-available" ? "Done" : "Running";
}

export function summarizeToolCall(activity: ToolTraceSummaryInput): string {
  const error = activity.error || resultError(activity.output);
  if (toolTraceState(activity.state, activity.output, activity.error) === "Failed") {
    return `${titleFor(activity.name)} failed${error ? `: ${scrubText(error).slice(0, 160)}` : "."}`;
  }

  if (activity.name === "search_restaurants") {
    const query = stringField(activity.input, "dishName");
    const output = isRecord(activity.output) ? activity.output : {};
    const restaurants = Array.isArray(output.restaurants) ? output.restaurants : [];
    const city = restaurants.length > 0 ? stringField(restaurants[0], "city") : null;
    const target = query ? `${query}${city ? ` in ${city}` : ""}` :
      stringField(activity.input, "cuisine") ?? "restaurants";
    return `Searched restaurants: ${target}, ${restaurants.length} ${restaurants.length === 1 ? "result" : "results"}`;
  }

  if (activity.name === "add_to_cart") {
    const dishId = stringField(activity.input, "dishId") ?? "dish";
    const quantity = numberField(activity.input, "quantity");
    const cart = outputCart(activity.output);
    const total = cart ? numberField(cart, "total") : null;
    const action = quantity === 0 ? `Removed ${dishId} from cart` :
      `Added ${dishId}${quantity === null ? "" : ` x${quantity}`} to cart`;
    return `${action}${total === null ? "" : `, total ${money.format(total)}`}`;
  }

  if (activity.name === "view_cart") {
    const cart = outputCart(activity.output);
    const items = cart && Array.isArray(cart.items) ? cart.items.length : null;
    const total = cart ? numberField(cart, "total") : null;
    return `Viewed cart${items === null ? "" : `, ${items} ${items === 1 ? "item" : "items"}`}${total === null ? "" : `, total ${money.format(total)}`}`;
  }

  if (activity.name === "get_menu") {
    const output = isRecord(activity.output) ? activity.output : {};
    const restaurant = isRecord(output.restaurant) ? output.restaurant : null;
    const name = restaurant ? stringField(restaurant, "name") : null;
    const dishes = Array.isArray(output.dishes) ? output.dishes.length : null;
    return `Loaded menu${name ? `: ${name}` : ""}${dishes === null ? "" : `, ${dishes} ${dishes === 1 ? "dish" : "dishes"}`}`;
  }

  if (activity.name === "preview_order") {
    const total = numberField(activity.output, "total");
    const eta = numberField(activity.output, "etaMinutes");
    return `Previewed order${total === null ? "" : `, total ${money.format(total)}`}${eta === null ? "" : `, ETA ${eta} min`}`;
  }

  if (activity.name === "place_order") {
    const status = stringField(activity.output, "status");
    return `Placed order${status ? `, ${status.toLocaleLowerCase().replaceAll("_", " ")}` : ""}`;
  }

  if (activity.name === "track_order") {
    const status = stringField(activity.output, "status");
    return `Tracked order${status ? `, ${status.toLocaleLowerCase().replaceAll("_", " ")}` : ""}`;
  }

  if (activity.name === "cancel_order") {
    const status = stringField(activity.output, "status");
    return `Cancelled order${status ? `, ${status.toLocaleLowerCase().replaceAll("_", " ")}` : ""}`;
  }

  return `${titleFor(activity.name)}${toolTraceState(activity.state, activity.output) === "Done" ? " completed" : " running"}`;
}

function scrubText(value: string): string {
  return value
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [redacted]")
    .replace(/\b(?:token|authorization|confirmation[\s_-]?id)["']?\s*[:=]\s*[^\s,;]+/gi, "[redacted]")
    .replace(/\b[A-Za-z0-9_-]{43}\b/g, "[redacted]");
}

export function sanitizeToolTraceValue(value: unknown): unknown {
  if (typeof value === "string") return scrubText(value);
  if (Array.isArray(value)) return value.map(sanitizeToolTraceValue);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => {
    if (/description/i.test(key)) return [];
    if (/token|authorization|secret|password|confirmation[_-]?id/i.test(key)) {
      return [[key, "[redacted]"]];
    }
    return [[key, sanitizeToolTraceValue(item)]];
  }));
}

export function formatToolTraceDetails(input: unknown, output: unknown): string {
  return JSON.stringify({
    input: sanitizeToolTraceValue(input),
    output: sanitizeToolTraceValue(output),
  }, null, 2) ?? "Tool details unavailable.";
}
