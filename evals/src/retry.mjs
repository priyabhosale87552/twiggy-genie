export class RateLimitError extends Error {
  constructor(retryAfterMs = null) {
    super("The Genie request was rate-limited.");
    this.name = "RateLimitError";
    this.retryAfterMs = retryAfterMs;
    this.code = "RATE_LIMITED";
  }
}

export class DailyQuotaError extends Error {
  constructor() {
    super("The model provider's daily quota is exhausted.");
    this.name = "DailyQuotaError";
    this.code = "DAILY_QUOTA_EXHAUSTED";
  }
}

export function isRateLimitMessage(message) {
  return /\b429\b|rate[\s_-]*limit|resource[_\s-]*exhausted|too many requests/i.test(message);
}

export function isDailyQuotaMessage(message) {
  if (typeof message !== "string") return false;
  const normalized = message.toLocaleLowerCase().replace(/[^a-z0-9]+/g, " ");
  const compact = normalized.replace(/\s+/g, "");
  const dailyReference =
    /\bdaily\b|\bper\s+day\b/i.test(normalized) ||
    /requestsperday|perday/i.test(compact);
  const quotaReference =
    /\bquota\b|\blimit\b|\brequest\b|\bexhausted\b|\bexceeded\b/i.test(normalized);
  return dailyReference && quotaReference;
}

export function retryAfterMilliseconds(value, now = Date.now()) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds * 1000;
  }
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - now) : null;
}

export function computeRetryDelayMs({
  attempt,
  baseDelayMs,
  maxDelayMs,
  retryAfterMs = null,
  random = Math.random,
}) {
  if (!Number.isInteger(attempt) || attempt < 0) {
    throw new RangeError("Retry attempt must be a non-negative integer.");
  }
  if (
    !Number.isFinite(baseDelayMs) ||
    baseDelayMs < 0 ||
    !Number.isFinite(maxDelayMs) ||
    maxDelayMs < baseDelayMs
  ) {
    throw new RangeError("Retry delays are invalid.");
  }
  if (retryAfterMs !== null) {
    return Math.min(maxDelayMs, Math.max(0, retryAfterMs));
  }

  const exponentialDelay = Math.min(maxDelayMs, baseDelayMs * (2 ** attempt));
  const jitter = Math.floor(random() * Math.min(1000, baseDelayMs / 4));
  return Math.min(maxDelayMs, exponentialDelay + jitter);
}
