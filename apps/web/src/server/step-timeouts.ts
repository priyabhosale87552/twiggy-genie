import { logRedactedError } from "./redacted-error.js";

export class StepTimeoutError extends Error {
  constructor(message: string, readonly stepName: string) {
    super(message);
    this.name = "StepTimeoutError";
  }
}

export class TurnBudgetExceededError extends Error {
  constructor(readonly stepName: string) {
    super("The 90-second chat turn budget was exhausted.");
    this.name = "TurnBudgetExceededError";
  }
}

export function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return /timeout|timed out|budget was exhausted|retry wait exceeds/i.test(`${error.name} ${error.message}`) ||
    (error.cause !== undefined && isTimeoutError(error.cause));
}

export async function runWithStepTimeout<T>(
  work: (signal: AbortSignal) => Promise<T>,
  options: {
    stepName: string;
    timeoutMs: number;
    requestId: string;
    turnDeadline?: number;
    wakeupMessage?: string;
    redactionSecrets?: readonly string[];
  },
): Promise<T> {
  const startedAt = Date.now();
  const hasTurnDeadline = options.turnDeadline !== undefined;
  const remaining = !hasTurnDeadline
    ? options.timeoutMs
    : options.turnDeadline - startedAt;
  if (remaining <= 0) {
    const error = new TurnBudgetExceededError(options.stepName);
    logRedactedError(`timeout step=${options.stepName} elapsedMs=0 requestId=${options.requestId}`, error, options.redactionSecrets);
    throw error;
  }

  const stepLimit = Math.min(options.timeoutMs, remaining);
  const turnLimitWon = hasTurnDeadline && remaining <= options.timeoutMs;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const elapsedMs = Date.now() - startedAt;
      const error = turnLimitWon
        ? new TurnBudgetExceededError(options.stepName)
        : new StepTimeoutError(options.wakeupMessage ?? "The API is waking up. Please try again in a moment.", options.stepName);
      logRedactedError(`timeout step=${options.stepName} elapsedMs=${elapsedMs} requestId=${options.requestId}`, error, options.redactionSecrets);
      controller.abort(error);
      reject(error);
    }, stepLimit);
  });

  try {
    return await Promise.race([work(controller.signal), timeoutPromise]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function createTimedFetch(options: {
  stepName: string;
  timeoutMs: number;
  requestId: string;
  turnDeadline?: number;
  redactionSecrets?: readonly string[];
}) {
  return (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    runWithStepTimeout(
      (signal) => fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal }),
      {
        ...options,
        wakeupMessage: "The API is waking up. Please try again in a moment.",
      },
    );
}
