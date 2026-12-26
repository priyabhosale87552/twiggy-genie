import { describe, expect, it, vi } from "vitest";
import { createProviderFetch, providerRetryDelayMs } from "./provider-retry-policy.js";
import { runWithStepTimeout, TurnBudgetExceededError } from "./step-timeouts.js";

describe("chat step deadlines", () => {
  it("fails a stalled MCP call with the waking-up message and logs its step and elapsed time", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let callSignal: AbortSignal | undefined;
    try {
      await expect(runWithStepTimeout(
        (signal) => {
          callSignal = signal;
          return new Promise<never>(() => {});
        },
        { stepName: "mcp get_menu", timeoutMs: 5, requestId: "request-123" },
      )).rejects.toMatchObject({
        name: "StepTimeoutError",
        message: "The API is waking up. Please try again in a moment.",
      });
      expect(log).toHaveBeenCalledWith(expect.stringContaining("timeout step=mcp get_menu elapsedMs="));
      expect(log).toHaveBeenCalledWith(expect.stringContaining("requestId=request-123"));
      expect(callSignal?.aborted).toBe(true);
    } finally {
      log.mockRestore();
    }
  });

  it("stops work when the shared turn deadline expires", async () => {
    await expect(runWithStepTimeout(
      async () => "never called",
      { stepName: "api load chat", timeoutMs: 20_000, turnDeadline: Date.now() - 1, requestId: "request-456" },
    )).rejects.toBeInstanceOf(TurnBudgetExceededError);
  });

  it("parses provider retry waits so waits over ten seconds can fail over immediately", () => {
    expect(providerRetryDelayMs(new Response("Please retry in 3 minutes", { status: 429 }), "Please retry in 3 minutes")).toBe(180_000);
    expect(providerRetryDelayMs(new Response("rate limited", {
      status: 429,
      headers: { "retry-after": "15" },
    }))).toBe(15_000);
    expect(providerRetryDelayMs(new Response("retry soon", { status: 429 }))).toBeNull();
  });

  it("rejects a long provider retry hint immediately instead of sleeping", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("Please retry in 3 minutes", { status: 429 }),
    );
    try {
      const fetchProvider = createProviderFetch({ requestId: "provider-delay", turnDeadline: Date.now() + 90_000 });
      await expect(fetchProvider("https://model.test", {})).rejects.toMatchObject({
        name: "ProviderWaitTooLongError",
      });
      expect(fetchMock).toHaveBeenCalledOnce();
    } finally {
      fetchMock.mockRestore();
    }
  });
});
