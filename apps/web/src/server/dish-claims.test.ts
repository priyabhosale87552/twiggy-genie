import { describe, expect, it, vi } from "vitest";
import { enforceDishClaimFields, replaceTextDeltasInUiStream, toolResultFallbackReply } from "./dish-claims";

describe("dish claim enforcement", () => {
  const activities = [{
    callId: "call-1",
    name: "search_restaurants",
    input: { dishName: "Kadai Paneer" },
    output: {
      matchingDishes: [{ name: "Kadai Paneer (Regular)", price: 250, etaMinutes: 20 }],
    },
  }];

  it("replaces unsupported variant prose with tool-backed dish fields", () => {
    expect(enforceDishClaimFields(
      "Kadai Paneer (Regular) is a big serving.",
      activities,
    )).toMatchObject({
      text: "Available dish options:\n- Kadai Paneer (Regular) — ₹250, 20 min ETA",
      replaced: true,
    });
  });

  it("builds a safe fallback reply from tool results after a stream failure", () => {
    const reply = toolResultFallbackReply(activities);

    expect(reply).toContain("Kadai Paneer (Regular)");
    expect(reply).toContain("250");
    expect(reply).toContain("20 min ETA");
    expect(reply).not.toContain("big serving");
  });

  it("reports downstream disconnects and cancels the response reader", async () => {
    const disconnected = vi.fn();
    const source = new ReadableStream<Uint8Array>({ pull() {} });
    const response = replaceTextDeltasInUiStream(source, () => "reply", disconnected);

    await response.cancel("client disconnected");

    expect(disconnected).toHaveBeenCalledWith("client disconnected");
  });

  it("replaces the live chat text delta as well", async () => {
    const source = [
      "data: {\"type\":\"text-start\",\"id\":\"t1\"}\n\n",
      "data: {\"type\":\"text-delta\",\"id\":\"t1\",\"delta\":\"unsupported\"}\n\n",
      "data: {\"type\":\"text-end\",\"id\":\"t1\"}\n\n",
    ].join("");
    const result = await new Response(replaceTextDeltasInUiStream(
      new Response(source).body!,
      () => "Available dish options: Kadai Paneer (Regular) — ₹250, 20 min ETA",
    )).text();

    expect(result).toContain("Available dish options: Kadai Paneer (Regular) — ₹250, 20 min ETA");
    expect(result).not.toContain("unsupported");
  });

  it("never replaces streamed text with an empty safety result", async () => {
    const source = `data: ${JSON.stringify({ type: "text-delta", id: "t1", delta: "The saved reply is pending." })}\n\n`;
    const result = await new Response(replaceTextDeltasInUiStream(
      new Response(source).body!,
      () => "",
    )).text();

    expect(result).toContain("The saved reply is pending.");
    expect(result).not.toContain('"delta":""');
  });

  it("inserts safe fallback text before finish when a tool-only stream has no text delta", async () => {
    const source = [
      `data: ${JSON.stringify({ type: "tool-input-start", id: "tool-1", toolName: "search_restaurants" })}\n\n`,
      `data: ${JSON.stringify({ type: "finish", finishReason: "stop" })}\n\n`,
    ].join("");
    const result = await new Response(replaceTextDeltasInUiStream(
      new Response(source).body!,
      () => "I couldn't complete that search. Please try again.",
    )).text();
    const events = result.split(/\r?\n\r?\n/).filter(Boolean).map((event) => {
      const dataLine = event.split(/\r?\n/).find((line) => line.startsWith("data: "));
      return dataLine ? JSON.parse(dataLine.slice(6)) as Record<string, unknown> : {};
    });
    const deltaIndex = events.findIndex((event) => event.type === "text-delta");
    const finishIndex = events.findIndex((event) => event.type === "finish");

    expect(events[deltaIndex]?.delta).toBe("I couldn't complete that search. Please try again.");
    expect(deltaIndex).toBeGreaterThanOrEqual(0);
    expect(finishIndex).toBeGreaterThan(deltaIndex);
  });
});
