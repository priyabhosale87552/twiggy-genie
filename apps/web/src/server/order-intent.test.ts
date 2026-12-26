import { describe, expect, it } from "vitest";
import { selectOrderCandidate, shouldCompleteOrderRequest } from "./order-intent";

const choices = [
  { position: 1, dishId: "D1", restaurantId: "R1", restaurantName: "One", name: "Spicy Dish", price: 200, spiceLevel: 4 },
  { position: 2, dishId: "D2", restaurantId: "R1", restaurantName: "One", name: "Mild Dish", price: 220, spiceLevel: 1 },
];

describe("explicit order completion", () => {
  it("only completes direct order requests when the requested dish is available", () => {
    expect(shouldCompleteOrderRequest("get me a light jain lunch", false)).toBe(false);
    expect(shouldCompleteOrderRequest("order Kadai Paneer", false)).toBe(true);
    expect(shouldCompleteOrderRequest("order something spicy", false)).toBe(false);
    expect(shouldCompleteOrderRequest("order paneer biryani", true)).toBe(false);
    expect(shouldCompleteOrderRequest("show me options", false)).toBe(false);
  });

  it("chooses the least spicy tool result for a light meal", () => {
    expect(selectOrderCandidate("get me a light jain lunch", choices)?.dishId).toBe("D2");
  });
});
