import { describe, expect, it } from "vitest";
import { loadSeedData } from "./seed-data.js";

describe("loadSeedData", () => {
  it("loads the source dataset without changing its ids", async () => {
    const data = await loadSeedData();

    expect(data.restaurants).toHaveLength(120);
    expect(data.restaurants[0]?.id).toBe("R001");
    expect(data.dishes).toHaveLength(3000);
    expect(data.dishes[0]?.id).toBe("D0001");
    expect(data.dishes.every((dish) =>
      data.restaurants.some((restaurant) => restaurant.id === dish.restaurant_id),
    )).toBe(true);
  });
});
