export function redactErrorMessage(error: unknown, secrets: readonly string[] = []): string {
  const causes: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current instanceof Error && depth < 4; depth += 1) {
    causes.push(`${current.name}: ${current.message}${current.stack ? `\n${current.stack}` : ""}`);
    current = current.cause;
  }
  if (causes.length === 0) causes.push(String(error));
  if (current !== undefined && !(current instanceof Error)) {
    causes.push(`cause: ${String(current)}`);
  }
  let message = causes.join(" <- ");

  for (const secret of secrets) {
    if (secret) {
      message = message.split(secret).join("[REDACTED]");
    }
  }

  return message
    // Long alphabetic words can be useful error names (for example
    // InvalidPromptConfiguration). Require a digit for generic key matching;
    // provider keys such as Google and Groq keys contain digits as well.
    .replace(/\b(?=[A-Za-z0-9_-]{20,}\b)(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]+\b/g, "[REDACTED_API_KEY]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
    .replace(/([?&](?:key|api[_-]?key|token|access[_-]?token|authorization)=)[^&\s]+/gi, "$1[REDACTED]")
    .replace(/\b((?:api[_-]?key|authorization|access[_-]?token|password|secret|token)\s*[:=]\s*["']?)[^,\s"'&}]+/gi, "$1[REDACTED]")
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, "$1[REDACTED]@")
    .slice(0, 2000);
}

export function logRedactedError(
  source: string,
  error: unknown,
  secrets: readonly string[] = [],
): void {
  console.error(`[${source}] ${redactErrorMessage(error, secrets)}`);
}
