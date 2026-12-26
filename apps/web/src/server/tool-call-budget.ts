export function createToolCallBudget(maxCalls: number) {
  if (!Number.isSafeInteger(maxCalls) || maxCalls < 1) {
    throw new RangeError("Tool-call budget must be a positive integer.");
  }
  let calls = 0;

  return {
    get calls(): number {
      return calls;
    },
    async run<T>(invoke: () => Promise<T>): Promise<T> {
      if (calls >= maxCalls) {
        return {
          isError: true,
          content: [{ type: "text", text: `This chat turn reached its limit of ${maxCalls} tool calls.` }],
        } as T;
      }
      calls += 1;
      return invoke();
    },
  };
}
