export class RunDeadlineExceededError extends Error {
  constructor() {
    super("The evaluation exceeded its maximum run time.");
    this.name = "RunDeadlineExceededError";
    this.code = "MAX_RUNTIME_EXCEEDED";
  }
}

export function hasRealModelAnswer(events) {
  const hasText = events.some((event) =>
    event?.type === "text-delta" &&
    typeof event.delta === "string" &&
    event.delta.trim().length > 0
  );
  const hasFinish = events.some((event) => event?.type === "finish");
  return hasText && hasFinish;
}

export function createRunControl({
  modelCallGapMs,
  maxRuntimeMs,
  elapsedBeforeMs = 0,
  now = () => performance.now(),
  wallNow = () => Date.now(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  lastModelCallAt = null,
}) {
  if (!Number.isFinite(modelCallGapMs) || modelCallGapMs < 0) {
    throw new RangeError("Model call gap must be a non-negative number.");
  }
  if (!Number.isFinite(maxRuntimeMs) || maxRuntimeMs <= 0) {
    throw new RangeError("Maximum run time must be a positive number.");
  }
  if (!Number.isFinite(elapsedBeforeMs) || elapsedBeforeMs < 0) {
    throw new RangeError("Elapsed run time must be a non-negative number.");
  }

  const processStartedAt = now();
  const timeSinceLastCall = lastModelCallAt === null
    ? null
    : Math.max(0, wallNow() - lastModelCallAt);
  let previousCallFinishedAt = timeSinceLastCall === null
    ? null
    : processStartedAt - timeSinceLastCall;
  let mostRecentModelCallAt = lastModelCallAt;

  function elapsedMs() {
    return elapsedBeforeMs + now() - processStartedAt;
  }

  function assertWithinDeadline() {
    if (elapsedMs() >= maxRuntimeMs) {
      throw new RunDeadlineExceededError();
    }
  }

  async function wait(ms) {
    assertWithinDeadline();
    if (ms >= maxRuntimeMs - elapsedMs()) {
      throw new RunDeadlineExceededError();
    }
    if (ms > 0) await sleep(ms);
    assertWithinDeadline();
  }

  async function beforeModelCall() {
    assertWithinDeadline();
    if (previousCallFinishedAt !== null) {
      const waitMs = Math.max(
        0,
        modelCallGapMs - (now() - previousCallFinishedAt),
      );
      const remainingMs = maxRuntimeMs - elapsedMs();
      if (waitMs >= remainingMs) {
        throw new RunDeadlineExceededError();
      }
      await wait(waitMs);
    }

    assertWithinDeadline();
    const remainingMs = maxRuntimeMs - elapsedMs();
    return {
      timeoutMs: Math.min(90_000, Math.max(1, Math.floor(remainingMs))),
      deadlineLimited: remainingMs < 90_000,
    };
  }

  function requestWindow(maxRequestMs = 15_000) {
    assertWithinDeadline();
    const remainingMs = maxRuntimeMs - elapsedMs();
    return {
      timeoutMs: Math.min(maxRequestMs, Math.max(1, Math.floor(remainingMs))),
      deadlineLimited: remainingMs < maxRequestMs,
    };
  }

  function afterModelCall() {
    previousCallFinishedAt = now();
    mostRecentModelCallAt = wallNow();
    return mostRecentModelCallAt;
  }

  return {
    afterModelCall,
    assertWithinDeadline,
    beforeModelCall,
    elapsedMs,
    lastModelCallAt: () => mostRecentModelCallAt,
    requestWindow,
    wait,
  };
}
