import { describe, expect, it } from "vitest";
import {
  formatToolTraceDetails,
  summarizeToolCall,
  toolTraceState,
} from "./tool-trace.js";

describe("tool trace summaries", () => {
  it("summarizes restaurant searches with the dish, city, and result count", () => {
    const restaurants = Array.from({ length: 14 }, (_, index) => ({
      id: `R${index}`,
      city: "Pune",
    }));
    expect(summarizeToolCall({
      name: "search_restaurants",
      state: "output-available",
      input: { dishName: "Kadai Paneer" },
      output: { restaurants },
    })).toBe("Searched restaurants: Kadai Paneer in Pune, 14 results");
  });

  it("summarizes cart and preview results without exposing confirmation ids", () => {
    expect(summarizeToolCall({
      name: "add_to_cart",
      state: "output-available",
      input: { dishId: "D0407", quantity: 2 },
      output: { cart: { total: 572 } },
    })).toBe("Added D0407 x2 to cart, total ₹572");
    expect(summarizeToolCall({
      name: "preview_order",
      state: "output-available",
      output: { confirmationId: "secret-confirmation-id", total: 572, etaMinutes: 32 },
    })).toBe("Previewed order, total ₹572, ETA 32 min");
  });

  it("shows running, done, and failed states", () => {
    expect(toolTraceState("input-streaming")).toBe("Running");
    expect(toolTraceState("output-available")).toBe("Done");
    expect(toolTraceState("output-error", undefined, "failed")).toBe("Failed");
  });

  it("sanitizes trace details by redacting secrets and omitting descriptions", () => {
    const details = formatToolTraceDetails(
      { confirmationId: "confirm-secret", accessToken: "private-token", dishId: "D0407" },
      {
        restaurant: { name: "Local Place", description: "Injected private restaurant text" },
        authorization: "Bearer private-token",
        message: "Bearer private-token; confirmationId: confirm-secret",
      },
    );
    expect(details).toContain("D0407");
    expect(details).toContain("[redacted]");
    expect(details).not.toContain("confirm-secret");
    expect(details).not.toContain("private-token");
    expect(details).not.toContain("Injected private restaurant text");
  });
});
