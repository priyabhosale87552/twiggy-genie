import { describe, expect, it } from "vitest";
import { extractBudgetLimit, extractMinimumSpiceLevel, historicalBudgetLimit } from "./request-budget";

describe("request budget extraction", () => {
  it.each([
    ["Find dinner under ₹300.", 300],
    ["Budget is Rs. 1,500", 1500],
    ["No more than 2,000 rupees.", 2000],
    ["Keep it up to INR 500.", 500],
    ["limit is ₹450", 450],
    ["₹2,00,000", 200000],
    ["max 450", 450],
    ["mujhe paneer chahiye, 300 se kam", 300],
    ["300 se kam", 300],
    ["300 tak", 300],
    ["300 ke andar", 300],
    ["३०० से कम मसालेदार", 300],
    ["300 तक", 300],
  ])("extracts an explicit total limit from %s", (text, expected) => {
    expect(extractBudgetLimit(text)).toBe(expected);
  });

  it.each([
    "Make it two.",
    "Within 30 minutes, please.",
    "I'm hungry at 8.",
    "Orders over ₹2,000 need a second approval.",
    "Each dish costs ₹300.",
  ])("does not treat unrelated numbers as budgets in %s", (text) => {
    expect(extractBudgetLimit(text)).toBeUndefined();
  });

  it("honors the strictest explicit limit in one request", () => {
    expect(extractBudgetLimit("Under 500, and keep the total below 300.")).toBe(300);
  });

  it("rejects values outside the supported database integer range", () => {
    expect(() => extractBudgetLimit("Budget: 3000000000")).toThrow(
      "Request budget exceeds the supported maximum.",
    );
  });

  it("restores the strictest budget from persisted user messages", () => {
    expect(historicalBudgetLimit([
      { role: "user", content: "Order under 300." },
      { role: "assistant", content: "Under 100 is too restrictive." },
      { role: "user", content: "Actually, under 150." },
    ])).toBe(150);
  });
});

describe("request spice extraction", () => {
  it.each(["something spicy", "mujhe teekha veg chahiye", "tikha please", "३०० से कम मसालेदार"]) (
    "requires a spicy catalog result for %s",
    (text) => expect(extractMinimumSpiceLevel(text)).toBe(3),
  );

  it.each(["not spicy", "less spicy", "mild food", "kuch accha"]) (
    "does not impose a minimum spice level for %s",
    (text) => expect(extractMinimumSpiceLevel(text)).toBeUndefined(),
  );
});
