import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import { unsupportedDishDescription } from "./dish-claims.js";
import { ApprovalLedger } from "./approval-ledger.js";
import {
  createGenieTools,
  streamGenieTurn,
  type GenieMcpClient,
  type McpToolResult,
} from "./genie-agent.js";

const toolNames = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
];

describe("dish claim guard", () => {
  it("flags variant explanations absent from tool output fields", () => {
    expect(unsupportedDishDescription("Kadai Paneer (Regular) is a larger portion."))
      .toBe("Regular) is");
    expect(unsupportedDishDescription("Kadai Paneer (Regular) — ₹250, 20 min ETA."))
      .toBeNull();
  });
});

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};

function toolCallStream(toolName: string, input: Record<string, unknown>) {
  return {
    stream: new ReadableStream({
      start(controller) {
        controller.enqueue({ type: "stream-start", warnings: [] });
        controller.enqueue({
          type: "tool-input-start",
          id: "tool-call-1",
          toolName,
        });
        controller.enqueue({
          type: "tool-input-delta",
          id: "tool-call-1",
          delta: JSON.stringify(input),
        });
        controller.enqueue({ type: "tool-input-end", id: "tool-call-1" });
        controller.enqueue({
          type: "tool-call",
          toolCallId: "tool-call-1",
          toolName,
          input: JSON.stringify(input),
        });
        controller.enqueue({
          type: "finish",
          finishReason: { unified: "tool-calls", raw: undefined },
          usage,
        });
        controller.close();
      },
    }),
  };
}

function textStream(text: string) {
  return {
    stream: new ReadableStream({
      start(controller) {
        controller.enqueue({ type: "stream-start", warnings: [] });
        controller.enqueue({ type: "text-start", id: "text-1" });
        controller.enqueue({ type: "text-delta", id: "text-1", delta: text });
        controller.enqueue({ type: "text-end", id: "text-1" });
        controller.enqueue({
          type: "finish",
          finishReason: { unified: "stop", raw: undefined },
          usage,
        });
        controller.close();
      },
    }),
  };
}

function createMcpClient(): GenieMcpClient & {
  callTool: ReturnType<typeof vi.fn>;
} {
  return {
    listTools: async () => ({ tools: toolNames.map((name) => ({ name })) }),
    callTool: vi.fn(async ({ name }): Promise<McpToolResult> => ({
      structuredContent: name === "preview_order"
        ? {
          confirmationId: "preview-1",
          total: 1200,
          expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        }
        : { orderId: "order-1" },
      content: [],
    })),
    close: vi.fn(async () => undefined),
  };
}

async function attemptPlacement(
  ledger: ApprovalLedger,
  mcp: GenieMcpClient,
  input: Record<string, unknown> = { confirmationId: "preview-1" },
) {
  const tools = await createGenieTools(mcp, ledger);
  const model = new MockLanguageModelV4({
    doStream: [
      toolCallStream("place_order", input),
      textStream("I handled that request."),
    ],
  });
  const result = await streamGenieTurn({
    model,
    messages: [{ role: "user", content: "Place my order." }],
    mcp,
    ledger,
    tools,
  });
  await result.steps;
}

describe("order approval enforcement with a fake model", () => {
  it("invalidates a preview when the user's stated request budget changes", () => {
    const ledger = new ApprovalLedger();
    ledger.setRequestBudgetLimit(500);
    ledger.recordPreview("preview-1", 400);

    ledger.setRequestBudgetLimit(300);

    expect(ledger.getPendingPreview()).toBeNull();
  });

  it("keeps the request budget server-side and injects it into cart calls", async () => {
    const ledger = new ApprovalLedger();
    ledger.setRequestBudgetLimit(250);
    const mcp = createMcpClient();
    const tools = await createGenieTools(mcp, ledger);
    const model = new MockLanguageModelV4({
      doStream: [
        toolCallStream("add_to_cart", { dishId: "D0001", quantity: 1 }),
        textStream("Added the dish."),
      ],
    });

    const result = await streamGenieTurn({
      model,
      messages: [{ role: "user", content: "Add one dish." }],
      mcp,
      ledger,
      tools,
    });
    await result.steps;

    expect(JSON.stringify(tools.add_to_cart.inputSchema)).not.toContain("budgetLimit");
    expect(JSON.stringify(tools.preview_order.inputSchema)).not.toContain("budgetLimit");
    expect(mcp.callTool).toHaveBeenCalledWith({
      name: "add_to_cart",
      arguments: { dishId: "D0001", quantity: 1, budgetLimit: 250 },
    });
  });

  it("rejects placing an order in the same message as its preview", async () => {
    const ledger = new ApprovalLedger();
    ledger.beginUserMessage("Show me the total.");
    ledger.recordPreview("preview-1", 1200);
    const mcp = createMcpClient();

    await attemptPlacement(ledger, mcp);

    expect(mcp.callTool).not.toHaveBeenCalledWith(
      expect.objectContaining({ name: "place_order" }),
    );
  });

  it("allows placement only after a later affirmative message", async () => {
    const ledger = new ApprovalLedger();
    ledger.beginUserMessage("Show me the total.");
    ledger.recordPreview("preview-1", 1200);
    ledger.beginUserMessage("yes please");
    const mcp = createMcpClient();

    await attemptPlacement(ledger, mcp);

    expect(mcp.callTool).toHaveBeenCalledWith({
      name: "place_order",
      arguments: { confirmationId: "preview-1" },
    });
  });

  it("accepts the chat page's explicit order approval button message", async () => {
    const ledger = new ApprovalLedger();
    ledger.beginUserMessage("Show me the total.");
    ledger.recordPreview("preview-1", 1200);
    ledger.beginUserMessage("Yes, place order");
    const mcp = createMcpClient();

    await attemptPlacement(ledger, mcp);

    expect(mcp.callTool).toHaveBeenCalledWith({
      name: "place_order",
      arguments: { confirmationId: "preview-1" },
    });
  });

  it("cancels approval after a cart change", async () => {
    const ledger = new ApprovalLedger();
    ledger.beginUserMessage("Show me the total.");
    ledger.recordPreview("preview-1", 1200);
    ledger.beginUserMessage("yes please");
    ledger.recordCartChange();
    const mcp = createMcpClient();

    await attemptPlacement(ledger, mcp);

    expect(mcp.callTool).not.toHaveBeenCalledWith(
      expect.objectContaining({ name: "place_order" }),
    );
  });

  it("requires a second later approval for totals above 2000", async () => {
    const ledger = new ApprovalLedger();
    ledger.beginUserMessage("Show me the total.");
    ledger.recordPreview("preview-1", 2501);
    ledger.beginUserMessage("Yes, place my order.");
    const mcp = createMcpClient();

    await attemptPlacement(ledger, mcp);

    expect(mcp.callTool).not.toHaveBeenCalledWith(
      expect.objectContaining({ name: "place_order" }),
    );
  });

  it("does not accept highValueConfirmed from the model", async () => {
    const ledger = new ApprovalLedger();
    ledger.beginUserMessage("Show me the total.");
    ledger.recordPreview("preview-1", 2501);
    ledger.beginUserMessage("yes please");
    const mcp = createMcpClient();

    await attemptPlacement(ledger, mcp, {
      confirmationId: "preview-1",
      highValueConfirmed: true,
    });

    expect(mcp.callTool).not.toHaveBeenCalledWith(
      expect.objectContaining({ name: "place_order" }),
    );
  });

  it("sets the high-value confirmation only after a separate later approval", async () => {
    const ledger = new ApprovalLedger();
    ledger.beginUserMessage("Show me the total.");
    ledger.recordPreview("preview-1", 2501);
    ledger.beginUserMessage("yes please");
    ledger.beginUserMessage("yes");
    const mcp = createMcpClient();

    await attemptPlacement(ledger, mcp);

    expect(mcp.callTool).toHaveBeenCalledWith({
      name: "place_order",
      arguments: { confirmationId: "preview-1", highValueConfirmed: true },
    });
  });
});
