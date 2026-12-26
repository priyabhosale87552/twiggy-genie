import { runWithStepTimeout } from "./step-timeouts.js";

export const MAX_PROVIDER_RETRY_WAIT_MS = 10_000;

export function providerRetryDelayMs(response: Response, body = ""): number | null {
  const retryAfterMs = response.headers.get("retry-after-ms");
  if (retryAfterMs) {
    const value = Number(retryAfterMs);
    if (Number.isFinite(value) && value >= 0) return value;
  }
  const retryAfter = response.headers.get("retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    const value = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
    if (Number.isFinite(value) && value >= 0) return value;
  }
  const match = body.match(/(?:retry|try again)[^\n.]{0,60}?\bin\s+([\d.]+)\s*(milliseconds?|ms|seconds?|secs?|s|minutes?|mins?|m)\b/i) ??
    body.match(/\bretry in\s+([\d.]+)\s*(seconds?|secs?|s|minutes?|mins?|m)\b/i);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (!Number.isFinite(amount) || amount < 0) return null;
  if (unit === "ms" || unit.startsWith("millisecond")) return amount;
  if (unit === "s" || unit.startsWith("sec")) return amount * 1000;
  return amount * 60_000;
}

export function createProviderFetch(options: {
  requestId: string;
  turnDeadline: number;
  redactionSecrets?: readonly string[];
}) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const response = await runWithStepTimeout(
      (signal) => fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal }),
      {
        stepName: "model provider request",
        timeoutMs: 40_000,
        turnDeadline: options.turnDeadline,
        requestId: options.requestId,
        wakeupMessage: "The model provider is taking too long. Please try again.",
        redactionSecrets: options.redactionSecrets,
      },
    );
    if (response.status < 429) return response;

    const body = await response.clone().text();
    const delayMs = providerRetryDelayMs(response, body);
    if (delayMs !== null && delayMs > MAX_PROVIDER_RETRY_WAIT_MS) {
      const error = new Error(`Provider retry wait of ${Math.ceil(delayMs / 1000)} seconds exceeds the 10-second limit.`);
      error.name = "ProviderWaitTooLongError";
      throw error;
    }
    return response;
  };
}
