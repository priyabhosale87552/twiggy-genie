import type { ServerToolActivity } from "./genie-agent";

const variantExplanationPattern = /\b(?:regular|large|special|combo)\b\)?\s+(?:is|means|includes|contains|comes with|has)\b/i;

interface DishData {
  name: string;
  price: number;
  etaMinutes: number;
}

export function unsupportedDishDescription(reply: string): string | null {
  return reply.match(variantExplanationPattern)?.[0] ?? null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function dishesFromActivities(activities: readonly ServerToolActivity[]): DishData[] {
  const dishes: DishData[] = [];
  for (const activity of activities) {
    if (activity.name !== "search_restaurants" && activity.name !== "get_menu") continue;
    const root = isRecord(activity.output) ? activity.output : null;
    if (!root) continue;
    const lists = [root.matchingDishes, root.suggestions, root.dishes];
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (!isRecord(item) || typeof item.name !== "string") continue;
        const price = item.price;
        const eta = item.etaMinutes;
        if (typeof price !== "number" || typeof eta !== "number") continue;
        dishes.push({ name: item.name, price, etaMinutes: eta });
      }
    }
  }
  return [...new Map(dishes.map((dish) => [dish.name, dish])).values()];
}

export function enforceDishClaimFields(
  reply: string,
  activities: readonly ServerToolActivity[],
): { text: string; replaced: boolean; reason: string | null } {
  const reason = unsupportedDishDescription(reply);
  if (!reason) return { text: reply, replaced: false, reason: null };
  return {
    text: toolResultFallbackReply(activities),
    replaced: true,
    reason,
  };
}

export function toolResultFallbackReply(activities: readonly ServerToolActivity[]): string {
  const dishes = dishesFromActivities(activities);
  if (dishes.length === 0) {
    return "I couldn’t verify dish details from the tool results. Please try again.";
  }
  const rows = dishes.map((dish) => `${dish.name} — ₹${dish.price}, ${dish.etaMinutes} min ETA`);
  return `Available dish options:\n${rows.map((row) => `- ${row}`).join("\n")}`;
}

export function replaceTextDeltasInUiStream(
  body: ReadableStream<Uint8Array>,
  replacement: () => string | Promise<string>,
  onCancel?: (reason: unknown) => void,
): ReadableStream<Uint8Array> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      reader = body.getReader();
      const decoder = new TextDecoder();
      const encoder = new TextEncoder();
      try {
        let source = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          source += decoder.decode(value, { stream: true });
        }
        source += decoder.decode();
        const candidate = await replacement();
        // A late safety/finalization callback must never erase text that was
        // already streamed. Callers should provide a tool-backed fallback;
        // preserving the original is the final guard against an empty swap.
        const safeText = candidate.trim().length > 0
          ? candidate
          : sourceTextDeltas(source).join("").trim();
        const events = source.split(/\r?\n\r?\n/);
        let inserted = false;
        const fallbackId = "genie-safe-fallback";
        const fallbackEvents = safeText.length > 0 ? [
          `data: ${JSON.stringify({ type: "text-start", id: fallbackId })}`,
          `data: ${JSON.stringify({ type: "text-delta", id: fallbackId, delta: safeText })}`,
          `data: ${JSON.stringify({ type: "text-end", id: fallbackId })}`,
        ] : [];
        const output: string[] = [];
        let hasFinish = false;
        for (const event of events) {
          const dataLine = event.split(/\r?\n/).find((line) => line.startsWith("data: "));
          if (dataLine === "data: [DONE]") {
            if (!hasFinish && safeText.trim().length > 0) {
              if (!inserted) {
                output.push(...fallbackEvents);
                inserted = true;
              }
              output.push(`data: ${JSON.stringify({ type: "finish", finishReason: "stop" })}`);
              hasFinish = true;
            }
            output.push(event);
            continue;
          }
          if (!dataLine) {
            if (event) output.push(event);
            continue;
          }
          try {
            const payload = JSON.parse(dataLine.slice(6)) as Record<string, unknown>;
            if (payload.type === "text-delta" && safeText.trim().length > 0) {
              if (!inserted) {
                inserted = true;
                output.push(event.replace(dataLine, `data: ${JSON.stringify({ ...payload, delta: safeText })}`));
              }
              continue;
            }
            if (payload.type === "finish" && safeText.trim().length > 0) {
              if (!inserted && safeText.trim().length > 0) {
                output.push(...fallbackEvents);
                inserted = true;
              }
              hasFinish = true;
            }
            output.push(event);
          } catch {
            output.push(event);
          }
        }
        if (safeText.trim().length > 0) {
          if (!inserted) output.push(...fallbackEvents);
          if (!hasFinish) output.push(`data: ${JSON.stringify({ type: "finish", finishReason: "stop" })}`);
        }
        const serialized = output.filter(Boolean).join("\n\n");
        controller.enqueue(encoder.encode(serialized));
        controller.close();
      } catch (error) {
        onCancel?.(error);
        controller.error(error);
      }
    },
    cancel(reason) {
      onCancel?.(reason);
      void reader?.cancel(reason);
    },
  });
}

function sourceTextDeltas(source: string): string[] {
  return source.split(/\r?\n\r?\n/).flatMap((event) => {
    const dataLine = event.split(/\r?\n/).find((line) => line.startsWith("data: "));
    if (!dataLine) return [];
    try {
      const payload = JSON.parse(dataLine.slice(6)) as Record<string, unknown>;
      return payload.type === "text-delta" && typeof payload.delta === "string" ? [payload.delta] : [];
    } catch {
      return [];
    }
  });
}
