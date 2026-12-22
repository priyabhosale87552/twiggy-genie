const rateLimitMessage =
  "Genie is temporarily rate-limited. Please retry after a short delay.";
const dailyQuotaMessage =
  "The model provider's daily quota is exhausted. Please resume after it resets.";

function nestedErrorValues(error: unknown): unknown[] {
  const pending: unknown[] = [error];
  const messages: unknown[] = [];
  const seen = new Set<object>();

  while (pending.length > 0) {
    const current = pending.pop();
    if (typeof current === "string") {
      messages.push(current);
      continue;
    }
    if (typeof current !== "object" || current === null || seen.has(current)) {
      continue;
    }
    seen.add(current);
    const value = current as Record<string, unknown>;
    if (Array.isArray(current)) {
      pending.push(...current);
      continue;
    }
    for (const key of ["message", "code", "cause", "details", "metadata", "quotaMetric", "quotaId", "reason"]) {
      if (key in value) pending.push(value[key]);
    }
  }

  return messages;
}

const rateLimitPattern =
  /\b429\b|rate[\s_-]*limit|resource[_\s-]*exhausted|too many requests/i;

function isDailyQuotaMessage(message: string): boolean {
  const normalized = message.toLocaleLowerCase().replace(/[^a-z0-9]+/g, " ");
  const compact = normalized.replace(/\s+/g, "");
  const dailyReference =
    /\bdaily\b|\bper\s+day\b/i.test(normalized) ||
    /requestsperday|perday/i.test(compact);
  const quotaReference =
    /\bquota\b|\blimit\b|\brequest\b|\bexhausted\b|\bexceeded\b/i.test(normalized) ||
    /quota|limits?|requests?|exhausted|exceeded/i.test(compact);
  return dailyReference && quotaReference;
}

export function isRateLimitError(error: unknown): boolean {
  const pending: unknown[] = [error];
  const seen = new Set<object>();

  while (pending.length > 0) {
    const current = pending.pop();
    if (typeof current === "string") {
      if (/\b429\b|rate[\s_-]*limit|resource[_\s-]*exhausted|too many requests/i.test(current)) {
        return true;
      }
      continue;
    }
    if (typeof current !== "object" || current === null || seen.has(current)) {
      continue;
    }
    seen.add(current);
    const value = current as Record<string, unknown>;
    if (value.status === 429 || value.statusCode === 429) {
      return true;
    }
    for (const key of ["message", "code", "cause"]) {
      if (key in value) pending.push(value[key]);
    }
  }

  return false;
}

export function isDailyQuotaError(error: unknown): boolean {
  return nestedErrorValues(error).some((message) =>
    typeof message === "string" && isDailyQuotaMessage(message)
  );
}

export function rateLimitUserMessage(): string {
  return rateLimitMessage;
}

export function dailyQuotaUserMessage(): string {
  return dailyQuotaMessage;
}
