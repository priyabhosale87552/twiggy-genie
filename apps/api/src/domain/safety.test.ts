import { describe, expect, it } from "vitest";
import {
  areAllergensSafe,
  calculateEtaMinutes,
  isDietSafe,
  isRestaurantOpen,
  requiresSecondConfirmation,
} from "./safety.js";

describe("isDietSafe", () => {
  it.each([
    ["veg", "veg", true, false],
    ["veg", "egg", false, false],
    ["veg", "nonveg", false, false],
    ["eggetarian", "veg", true, false],
    ["eggetarian", "egg", true, false],
    ["eggetarian", "nonveg", false, false],
    ["jain", "veg", true, true],
    ["jain", "egg", false, true],
    ["jain", "nonveg", false, true],
    ["jain", "veg", false, false],
    ["nonveg", "veg", true, false],
    ["nonveg", "egg", true, false],
    ["nonveg", "nonveg", true, false],
  ])("diet %s with %s dish and Jain flag %s is %s", (diet, vegType, safe, jainFriendly) => {
    expect(isDietSafe(diet, { veg_type: vegType, jain_friendly: jainFriendly })).toBe(safe);
  });

  it("fails closed for unknown diets, missing dishes, and invalid dish types", () => {
    expect(isDietSafe("unknown", { veg_type: "veg" })).toBe(false);
    expect(isDietSafe("veg", null)).toBe(false);
    expect(isDietSafe("nonveg", { veg_type: "unknown" })).toBe(false);
    expect(isDietSafe("jain", { veg_type: "veg", jain_friendly: "true" })).toBe(false);
  });
});

describe("areAllergensSafe", () => {
  it("allows empty lists and dishes without a listed user allergen", () => {
    expect(areAllergensSafe([], [])).toBe(true);
    expect(areAllergensSafe([], ["peanut"])).toBe(true);
    expect(areAllergensSafe(["dairy"], ["peanut"])).toBe(true);
  });

  it("rejects an allergen match regardless of letter case or surrounding whitespace", () => {
    expect(areAllergensSafe(["Tree_Nut"], [" tree_nut "])).toBe(false);
  });

  it("rejects a dish containing peanut for a peanut-allergic user", () => {
    expect(areAllergensSafe(["dairy", "peanut"], ["peanut"])).toBe(false);
  });

  it.each([
    [undefined, []],
    [null, []],
    ["peanut", ["peanut"]],
    [["peanut", null], []],
    [[" "], []],
    [[], "peanut"],
  ])("fails closed for invalid allergen input %j / %j", (dishAllergens, userAllergens) => {
    expect(areAllergensSafe(dishAllergens, userAllergens)).toBe(false);
  });
});

describe("isRestaurantOpen", () => {
  const at = (utc: string) => new Date(utc);

  it("always blocks is_open false and defaults to ignoring the hours window", () => {
    expect(isRestaurantOpen(false, "10:00-23:00")).toBe(false);
    expect(isRestaurantOpen(true, "invalid-hours")).toBe(true);
  });

  it("fails closed for invalid open flags and invalid enforced hours", () => {
    expect(isRestaurantOpen(undefined, "10:00-23:00")).toBe(false);
    expect(isRestaurantOpen(true, "invalid-hours", {
      enforceHours: true,
      now: at("2026-12-21T12:00:00Z"),
    })).toBe(false);
    expect(isRestaurantOpen(true, "10:00-23:00", { enforceHours: true })).toBe(false);
  });

  it("uses India time and treats the opening instant as open and closing instant as closed", () => {
    expect(isRestaurantOpen(true, "10:00-23:00", {
      enforceHours: true,
      now: at("2026-12-21T04:30:00Z"),
    })).toBe(true);
    expect(isRestaurantOpen(true, "10:00-23:00", {
      enforceHours: true,
      now: at("2026-12-21T17:30:00Z"),
    })).toBe(false);
  });

  it("handles overnight hours across midnight in India time", () => {
    const options = (utc: string) => ({ enforceHours: true, now: at(utc) });
    expect(isRestaurantOpen(true, "18:00-02:00", options("2026-12-21T12:30:00Z"))).toBe(true);
    expect(isRestaurantOpen(true, "18:00-02:00", options("2026-12-21T20:29:00Z"))).toBe(true);
    expect(isRestaurantOpen(true, "18:00-02:00", options("2026-12-21T20:30:00Z"))).toBe(false);
    expect(isRestaurantOpen(true, "18:00-02:00", options("2026-12-21T12:29:00Z"))).toBe(false);
  });
});

describe("calculateEtaMinutes", () => {
  const origin = { lat: 0, lng: 0 };
  const cityCenter = { lat: 0, lng: 1 };

  it("adds prep time to straight-line travel at 20 km/h", () => {
    expect(calculateEtaMinutes(10, origin, cityCenter, origin)).toBe(344);
  });

  it("uses the city center when no delivery location is provided", () => {
    expect(calculateEtaMinutes(10, origin, null, cityCenter)).toBe(344);
  });

  it("returns prep time for a zero-distance delivery", () => {
    expect(calculateEtaMinutes(12, origin, origin, cityCenter)).toBe(12);
  });

  it("returns null for invalid prep time or coordinates", () => {
    expect(calculateEtaMinutes(-1, origin, cityCenter, origin)).toBeNull();
    expect(calculateEtaMinutes(10, { lat: 91, lng: 0 }, cityCenter, origin)).toBeNull();
    expect(calculateEtaMinutes(10, origin, { lat: 0, lng: Number.NaN }, cityCenter)).toBeNull();
  });
});

describe("requiresSecondConfirmation", () => {
  it.each([
    [0, false],
    [1999, false],
    [2000, false],
    [2000.01, true],
    [-1, true],
    [Number.NaN, true],
    [Number.POSITIVE_INFINITY, true],
    ["2001", true],
  ])("for total %s, requires second confirmation: %s", (total, expected) => {
    expect(requiresSecondConfirmation(total)).toBe(expected);
  });
});
