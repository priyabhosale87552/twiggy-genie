import { describe, expect, it } from "vitest";
import { sanitizeModelSearchFilters, trustedSearchFiltersFromUserMessages } from "./trusted-search-filters";

describe("trusted search filters", () => {
  it.each([
    "order something spicy under 300, rated 4+ and within 30 minutes",
    "mujhe kuch teekha veg chahiye, 300 se kam, 4 rating, 30 mins mein",
    "३०० से कम मसालेदार शाकाहारी खाना, rating 4, 30 मिनट में",
  ])("derives only stated constraints from %s", (content) => {
    const filters = trustedSearchFiltersFromUserMessages([{ role: "user", content }]);
    expect(filters).toMatchObject({ maxPrice: 300, minSpiceLevel: 3 });
  });

  it("drops invented model filters and replaces them with stated constraints", () => {
    const trusted = trustedSearchFiltersFromUserMessages([
      { role: "user", content: "order something spicy" },
    ]);
    const result = sanitizeModelSearchFilters({
      cuisine: "", maxPrice: 5, minRating: 3, maxEtaMinutes: 60,
      minSpiceLevel: 0, veg: false,
    }, trusted);

    expect(result.filters).toEqual({ minSpiceLevel: 3 });
    expect(result.dropped).toEqual(["veg", "maxPrice", "minRating", "maxEtaMinutes"]);
  });

  it("keeps user stated cuisine, price, rating, ETA, diet, and spice", () => {
    const filters = trustedSearchFiltersFromUserMessages([
      { role: "user", content: "Chinese veg food under 300, rating above 4, within 25 minutes, spicy" },
    ]);
    expect(filters).toMatchObject({
      cuisine: "Chinese", veg: true, maxPrice: 300, minRating: 4,
      maxEtaMinutes: 25, minSpiceLevel: 3,
    });
  });

  it("does not carry an earlier dish name into a new vague turn", () => {
    const filters = trustedSearchFiltersFromUserMessages([
      { role: "user", content: "order Kadai Paneer" },
      { role: "assistant", content: "Here are Kadai Paneer options. Which one?" },
      { role: "user", content: "something sweet" },
    ]);

    expect(filters).not.toHaveProperty("dishName");
  });
});
