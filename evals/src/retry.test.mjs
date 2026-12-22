import assert from "node:assert/strict";
import test from "node:test";
import {
  DailyQuotaError,
  computeRetryDelayMs,
  isDailyQuotaMessage,
  isRateLimitMessage,
  RateLimitError,
  retryAfterMilliseconds,
} from "./retry.mjs";

test("detects an exhausted daily quota separately from a transient rate limit", () => {
  assert.equal(
    isDailyQuotaMessage("Quota exceeded for GenerateContentRequestsPerDay"),
    true,
  );
  assert.equal(isDailyQuotaMessage("quota exceeded for requests_per_day_per_project"), true);
  assert.equal(isDailyQuotaMessage("429 Too Many Requests"), false);
  assert.equal(isDailyQuotaMessage("RESOURCE_EXHAUSTED"), false);
  assert.ok(new DailyQuotaError() instanceof Error);
  assert.equal(new DailyQuotaError() instanceof RateLimitError, false);
});

test("detects rate limits without treating other failures as retryable", () => {
  assert.equal(isRateLimitMessage("429 Too Many Requests"), true);
  assert.equal(isRateLimitMessage("RESOURCE_EXHAUSTED"), true);
  assert.equal(isRateLimitMessage("Genie is temporarily rate-limited. Please retry."), true);
  assert.equal(isRateLimitMessage("Internal server error"), false);
});

test("parses numeric and HTTP-date Retry-After values", () => {
  assert.equal(retryAfterMilliseconds("2"), 2000);
  assert.equal(
    retryAfterMilliseconds("Tue, 22 Dec 2026 10:00:02 GMT", Date.parse("2026-12-22T10:00:00Z")),
    2000,
  );
  assert.equal(retryAfterMilliseconds("invalid"), null);
});

test("backs off exponentially with bounded jitter and honors Retry-After", () => {
  assert.equal(computeRetryDelayMs({
    attempt: 0,
    baseDelayMs: 5000,
    maxDelayMs: 60000,
    random: () => 0,
  }), 5000);
  assert.equal(computeRetryDelayMs({
    attempt: 1,
    baseDelayMs: 5000,
    maxDelayMs: 60000,
    random: () => 0,
  }), 10000);
  assert.equal(computeRetryDelayMs({
    attempt: 0,
    baseDelayMs: 5000,
    maxDelayMs: 60000,
    retryAfterMs: 7000,
  }), 7000);
});
