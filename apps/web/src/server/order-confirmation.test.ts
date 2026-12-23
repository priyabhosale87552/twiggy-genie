import { describe, expect, it, vi } from "vitest";
import { ApprovalLedger } from "./approval-ledger.js";
import {
  createPendingOrderPreview,
  confirmPendingOrder,
  previewAfterCartChange,
  type DirectOrderConfirmationResult,
} from "./order-confirmation";
import type { GenieMcpClient, McpToolResult } from "./genie-agent";

function createLedger(total = 900, expiresAt = new Date(Date.now() + 60_000)) {
  const ledger = new ApprovalLedger();
  ledger.recordPreview("confirmation-1", total, expiresAt);
  return ledger;
}

function createMcp(result?: McpToolResult): GenieMcpClient & {
  callTool: ReturnType<typeof vi.fn>;
} {
  return {
    listTools: async () => ({ tools: [] }),
    callTool: vi.fn(async () => result ?? {
      structuredContent: {
        id: "O001",
        status: "PLACED",
        confirmationId: "confirmation-1",
      },
      content: [],
    }),
    close: vi.fn(async () => undefined),
  };
}

describe("direct order confirmation", () => {
  it("places one order from a single explicit click approval", async () => {
    const mcp = createMcp();
    const result = await confirmPendingOrder(createLedger(), mcp, "Yes, place order");

    expect(result).toEqual({
      status: "placed",
      orderId: "O001",
      orderStatus: "PLACED",
    });
    expect(mcp.callTool).toHaveBeenCalledTimes(1);
    expect(mcp.callTool).toHaveBeenCalledWith({
      name: "place_order",
      arguments: { confirmationId: "confirmation-1" },
    });
  });

  it("places exactly once when two approvals race", async () => {
    let finishPlacement!: (result: McpToolResult) => void;
    const mcp = createMcp();
    mcp.callTool.mockImplementation(() => new Promise((resolve) => {
      finishPlacement = resolve;
    }));
    const ledger = createLedger();

    const first = confirmPendingOrder(ledger, mcp, "yes");
    const second = await confirmPendingOrder(ledger, mcp, "Yes, place order", "button");

    expect(second).toMatchObject({
      status: "rejected",
      reason: "Order placement is already in progress.",
    });
    finishPlacement({
      structuredContent: { id: "O001", status: "PLACED" },
      content: [],
    });
    await expect(first).resolves.toMatchObject({ status: "placed", orderId: "O001" });
    expect(mcp.callTool).toHaveBeenCalledTimes(1);
  });

  it("does not place an order without a clear approval", async () => {
    const mcp = createMcp();
    const result = await confirmPendingOrder(createLedger(), mcp, "What is in my cart?");

    expect(result).toMatchObject({ status: "rejected" });
    expect(mcp.callTool).not.toHaveBeenCalled();
  });

  it("treats a clear Hinglish refusal as no and voids the preview", async () => {
    const ledger = createLedger();
    const mcp = createMcp();

    await expect(confirmPendingOrder(ledger, mcp, "nahi rehne do"))
      .resolves.toEqual({ status: "declined" });
    expect(ledger.getPendingPreview()).toBeNull();
    expect(await confirmPendingOrder(ledger, mcp, "haan")).toMatchObject({ status: "rejected" });
    expect(mcp.callTool).not.toHaveBeenCalled();
  });

  it("requires a second approval for orders above 2000", async () => {
    const ledger = createLedger(2501);
    const mcp = createMcp();
    const first = await confirmPendingOrder(ledger, mcp, "yes");

    expect(first).toEqual({ status: "awaiting-second-approval" });
    expect(mcp.callTool).not.toHaveBeenCalled();

    const typedAgain = await confirmPendingOrder(ledger, mcp, "confirm");
    expect(typedAgain).toEqual({ status: "awaiting-second-approval" });
    expect(mcp.callTool).not.toHaveBeenCalled();

    const second = await confirmPendingOrder(ledger, mcp, "Yes, place order", "button");

    expect(second).toMatchObject({ status: "placed", orderId: "O001" });
    expect(mcp.callTool).toHaveBeenCalledWith({
      name: "place_order",
      arguments: {
        confirmationId: "confirmation-1",
        highValueConfirmed: true,
      },
    });
  });

  it("cancels expired or cart-changed previews without calling place_order", async () => {
    const expiredLedger = createLedger(900, new Date(Date.now() - 1));
    const mcp = createMcp();
    const expired = await confirmPendingOrder(expiredLedger, mcp, "yes");
    expect(expired).toMatchObject({ status: "rejected", cancelled: true });

    const changedLedger = createLedger();
    changedLedger.recordCartChange();
    const changed = await confirmPendingOrder(changedLedger, mcp, "yes");
    expect(changed).toMatchObject({ status: "rejected", cancelled: true });
    expect(mcp.callTool).not.toHaveBeenCalled();
  });

  it("clears the pending preview when the commerce service rejects placement", async () => {
    const mcp = createMcp({
      isError: true,
      content: [{ type: "text", text: "Confirmation expired." }],
    });
    const ledger = createLedger();
    const result: DirectOrderConfirmationResult =
      await confirmPendingOrder(ledger, mcp, "confirm");

    expect(result).toMatchObject({ status: "rejected", cancelled: true });
    expect(ledger.getPendingPreview()).toBeNull();
  });

  it("creates and stores a preview when approval arrives with a non-empty cart", async () => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const mcp = createMcp();
    mcp.callTool.mockImplementation(async ({ name }) => {
      if (name === "view_cart") {
        return { structuredContent: { cart: { items: [{ dishId: "D0001" }] } }, content: [] };
      }
      return {
        structuredContent: {
          confirmationId: "confirmation-1",
          cartRevision: 3,
          total: 900,
          etaMinutes: 35,
          expiresAt,
          requiresHighValueConfirmation: false,
          profileBudget: null,
          exceedsProfileBudget: false,
          items: [{
            dishId: "D0001",
            name: "Dosa",
            quantity: 1,
            unitPrice: 900,
            subtotal: 900,
          }],
        },
        content: [],
      };
    });
    const ledger = new ApprovalLedger();

    const result = await createPendingOrderPreview(ledger, mcp);

    expect(result).toMatchObject({
      status: "created",
      preview: { confirmationId: "confirmation-1", total: 900, etaMinutes: 35 },
    });
    expect(ledger.getPendingPreview()?.confirmationId).toBe("confirmation-1");
    expect(mcp.callTool.mock.calls.map(([call]) => call.name))
      .toEqual(["view_cart", "preview_order"]);
  });

  it("does not create a preview for an empty cart", async () => {
    const mcp = createMcp();
    mcp.callTool.mockImplementation(async () => ({
      structuredContent: { cart: { items: [] } },
      content: [],
    }));

    await expect(createPendingOrderPreview(new ApprovalLedger(), mcp))
      .resolves.toEqual({ status: "empty-cart" });
    expect(mcp.callTool).toHaveBeenCalledTimes(1);
  });

  it("automatically previews a non-empty cart after a successful cart change", async () => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const mcp = createMcp();
    mcp.callTool.mockImplementation(async ({ name }) => name === "view_cart"
      ? {
        structuredContent: { cart: { items: [{ dishId: "D0001" }] } },
        content: [],
      }
      : {
        structuredContent: {
          confirmationId: "confirmation-1",
          cartRevision: 3,
          total: 900,
          etaMinutes: 35,
          expiresAt,
          requiresHighValueConfirmation: false,
          profileBudget: null,
          exceedsProfileBudget: false,
          items: [{
            dishId: "D0001",
            name: "Dosa",
            quantity: 1,
            unitPrice: 900,
            subtotal: 900,
          }],
        },
        content: [],
      });
    const ledger = new ApprovalLedger();

    const previewActivity = await previewAfterCartChange(ledger, mcp, [{
      callId: "add-call",
      name: "add_to_cart",
      input: { dishId: "D0001", quantity: 1 },
      output: { cart: { items: [{ dishId: "D0001" }] } },
    }]);

    expect(previewActivity).toMatchObject({
      name: "preview_order",
      input: {},
      output: { confirmationId: "confirmation-1", total: 900, etaMinutes: 35 },
    });
    expect(ledger.getPendingPreview()?.confirmationId).toBe("confirmation-1");
    expect(mcp.callTool.mock.calls.map(([call]) => call.name))
      .toEqual(["view_cart", "preview_order"]);
  });

  it("does not preview after a failed or unrelated tool call", async () => {
    const mcp = createMcp();
    const ledger = new ApprovalLedger();
    const failed = await previewAfterCartChange(ledger, mcp, [{
      callId: "failed-add",
      name: "add_to_cart",
      input: {},
      output: { error: "Rejected." },
    }]);
    const unrelated = await previewAfterCartChange(ledger, mcp, [{
      callId: "search",
      name: "search_restaurants",
      input: {},
      output: {},
    }]);

    expect(failed).toBeNull();
    expect(unrelated).toBeNull();
    expect(mcp.callTool).not.toHaveBeenCalled();
  });
});
