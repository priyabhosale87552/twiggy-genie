import { describe, expect, it } from "vitest";
import { dishUnavailableReply } from "./dish-search-reply.js";

describe("code-built unavailable dish replies", () => {
  it("uses up to three safe alternatives returned for the same dish family", () => {
    const reply = dishUnavailableReply([{
      callId: "call-1",
      name: "search_restaurants",
      input: { dishName: "laddu" },
      output: {
        dishSearchStatus: "no_match",
        hasNearMatches: false,
        message: "No exact or near dish-name match; safe dishes from the same family are suggested below.",
        suggestions: [
          { name: "Gulab Jamun", price: 100, etaMinutes: 20 },
          { name: "Rasmalai", price: 120, etaMinutes: 22 },
          { name: "Fruit Custard", price: 90, etaMinutes: 18 },
          { name: "Unsafe fourth option", price: 80, etaMinutes: 10 },
        ],
      },
    }]);

    expect(reply).toContain("laddu isn't available in your city");
    expect(reply).toContain("Gulab Jamun — ₹100, 20 min ETA");
    expect(reply).toContain("Fruit Custard — ₹90, 18 min ETA");
    expect(reply).not.toContain("Unsafe fourth option");
  });

  it("does not claim generic alternatives are from the same family", () => {
    expect(dishUnavailableReply([{
      callId: "call-2", name: "search_restaurants", input: { dishName: "mushroom korma" },
      output: {
        dishSearchStatus: "no_match", hasNearMatches: false,
        message: "No close dish-name match; safe local alternatives are suggested below.",
        suggestions: [{ name: "Safe Dish", price: 100, etaMinutes: 20 }],
      },
    }])).toContain("couldn't find safe options from the same dish family");
  });
});
