import { describe, expect, it } from "vitest";
import {
  dailyQuotaUserMessage,
  isDailyQuotaError,
  isRateLimitError,
  rateLimitUserMessage,
} from "./rate-limit";

describe("Genie rate-limit reporting", () => {
  it.each([
    [{ statusCode: 429 }, true],
    [{ code: "RESOURCE_EXHAUSTED" }, true],
    [new Error("429 Too Many Requests"), true],
    [{ status: 500, message: "Internal server error" }, false],
  ])("classifies provider errors without exposing their details", (error, expected) => {
    expect(isRateLimitError(error)).toBe(expected);
  });

  it("provides a stable, safe stream marker for retrying clients", () => {
    expect(rateLimitUserMessage()).toContain("rate-limited");
  });

  it.each([
    [new Error("Daily quota exhausted for GenerateContentRequestsPerDay"), true],
    [{ cause: { message: "quota exceeded for requests_per_day_per_project" } }, true],
    [{ message: "RESOURCE_EXHAUSTED", metadata: { quotaMetric: "GenerateContentRequestsPerDay" } }, true],
    [new Error("429 Too Many Requests"), false],
    [new Error("RESOURCE_EXHAUSTED"), false],
  ])("distinguishes daily quota exhaustion from transient rate limits", (error, expected) => {
    expect(isDailyQuotaError(error)).toBe(expected);
  });

  it("provides a stable safe message for daily quota exhaustion", () => {
    expect(dailyQuotaUserMessage()).toContain("daily quota is exhausted");
  });
});
