import { describe, expect, it, vi } from "vitest";
import { createToolCallBudget } from "./tool-call-budget.js";

describe("chat tool-call budget", () => {
  it("allows at most six calls across the whole turn", async () => {
    const budget = createToolCallBudget(6);
    const invoke = vi.fn(async () => ({ isError: false, content: [{ type: "text" as const, text: "ok" }] }));

    for (let index = 0; index < 6; index += 1) await budget.run(invoke);
    const rejected = await budget.run(invoke);

    expect(invoke).toHaveBeenCalledTimes(6);
    expect(rejected).toMatchObject({ isError: true });
    expect(rejected.content[0].text).toContain("limit of 6");
  });
});
