import { describe, expect, it } from "vitest";
import { dishUnavailableReply, explicitDishSearchTerm, hasConcreteCatalogGoal } from "./dish-search-reply.js";

describe("code-built unavailable dish replies", () => {
  it("extracts direct dish requests while leaving vague meal goals to the agent", () => {
    expect(explicitDishSearchTerm("order 10 paneer biryanis for the office")).toBe("paneer biryani");
    expect(explicitDishSearchTerm("chicken biryani for two")).toBe("chicken biryani");
    expect(explicitDishSearchTerm("get me a light jain lunch")).toBeNull();
    expect(explicitDishSearchTerm("something nice")).toBeNull();
    expect(hasConcreteCatalogGoal("jain food, gluten free")).toBe(true);
  });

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

    expect(reply).toContain("laddu is not available here");
    expect(reply).toContain("Gulab Jamun - Rs 100, 20 min ETA");
    expect(reply).toContain("Fruit Custard - Rs 90, 18 min ETA");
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

  it("uses a safe menu result as a same-family fallback and states unavailability clearly", () => {
    const reply = dishUnavailableReply([
      {
        callId: "call-3", name: "search_restaurants", input: { dishName: "Paneer Biryani" },
        output: { dishSearchStatus: "no_match", hasNearMatches: false, message: "No safe same-family options in the first search." },
      },
      {
        callId: "call-4", name: "get_menu", input: { restaurantId: "R1" },
        output: { dishes: [{ name: "Veg Biryani" }, { name: "Gulab Jamun" }] },
      },
    ]);

    expect(reply).toContain("Paneer Biryani is not available here");
    expect(reply).toContain("Veg Biryani");
    expect(reply).not.toContain("Gulab Jamun");
  });
});
