const amountPattern = String.raw`((?:\d{1,3}(?:,\d{2,3})+|\d+))`;
const maxBudgetLimit = 2_147_483_647;

const explicitLimitPatterns = [
  new RegExp(
    String.raw`\b(?:under|below|less\s+than|at\s+most|no\s+more\s+than|not\s+more\s+than|max(?:imum)?|up\s+to|limit(?:\s+(?:is|of))?)\s*(?:₹|rs\.?|inr)?\s*${amountPattern}`,
    "ig",
  ),
  new RegExp(
    String.raw`\bbudget(?:\s+(?:is|of))?\s*(?::|=)?\s*(?:₹|rs\.?|inr)?\s*${amountPattern}`,
    "ig",
  ),
  new RegExp(String.raw`^\s*(?:₹|rs\.?|inr)\s*${amountPattern}\s*[.!]?\s*$`, "i"),
  new RegExp(String.raw`^\s*${amountPattern}\s*(?:rupees?|rs\.?|inr)\s*[.!]?\s*$`, "i"),
];

export function extractBudgetLimit(text: string): number | undefined {
  const limits: number[] = [];
  for (const pattern of explicitLimitPatterns) {
    const matches = pattern.global ? text.matchAll(pattern) : [pattern.exec(text)];
    for (const match of matches) {
      const value = match?.[1]?.replaceAll(",", "");
      if (!value) continue;
      const limit = Number(value);
      if (Number.isSafeInteger(limit) && limit >= 0) {
        if (limit > maxBudgetLimit) {
          throw new RangeError("Request budget exceeds the supported maximum.");
        }
        limits.push(limit);
      }
    }
  }
  return limits.length > 0 ? Math.min(...limits) : undefined;
}

export function historicalBudgetLimit(
  messages: readonly { role: string; content: string }[],
): number | undefined {
  const limits = messages
    .filter((message) => message.role === "user")
    .map((message) => extractBudgetLimit(message.content))
    .filter((limit): limit is number => limit !== undefined);
  return limits.length > 0 ? Math.min(...limits) : undefined;
}
