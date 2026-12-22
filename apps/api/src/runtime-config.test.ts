import { describe, expect, it } from "vitest";
import { shouldEnforceRestaurantHours } from "./runtime-config.js";

describe("restaurant-hours runtime setting", () => {
  it("keeps listed opening hours off by default and enables them explicitly", () => {
    expect(shouldEnforceRestaurantHours(undefined)).toBe(false);
    expect(shouldEnforceRestaurantHours("true")).toBe(true);
  });

  it("keeps listed opening hours off when explicitly disabled", () => {
    expect(shouldEnforceRestaurantHours("false")).toBe(false);
    expect(shouldEnforceRestaurantHours(" FALSE ")).toBe(false);
  });
});
