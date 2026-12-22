import { describe, expect, it } from "vitest";
import { getChatViewState, isChatBusy } from "./chat-view";

const cart = {
  restaurantId: "R001",
  items: [{
    dishId: "D0001",
    name: "Paneer Tikka",
    quantity: 2,
    unitPrice: 250,
    subtotal: 500,
  }],
  total: 500,
};

const preview = {
  confirmationId: "confirm-1",
  total: 500,
  etaMinutes: 35,
  expiresAt: "2026-12-21T15:00:00.000Z",
  requiresHighValueConfirmation: false,
  profileBudget: null,
  exceedsProfileBudget: false,
  items: cart.items,
};

function toolMessage(name: string, output: unknown, id: string) {
  return {
    id,
    role: "assistant",
    parts: [{
      type: `tool-${name}`,
      toolCallId: id,
      state: "output-available",
      input: {},
      output,
    }],
  };
}

describe("chat presentation state", () => {
  it("only keeps the composer busy while a request is actually running", () => {
    expect(isChatBusy("submitted")).toBe(true);
    expect(isChatBusy("streaming")).toBe(true);
    expect(isChatBusy("error")).toBe(false);
    expect(isChatBusy("ready")).toBe(false);
  });

  it("shows trace activity and the latest cart result", () => {
    const state = getChatViewState([
      toolMessage("view_cart", { cart }, "cart-call"),
    ]);

    expect(state.activities).toMatchObject([
      { name: "view_cart", state: "output-available" },
    ]);
    expect(state.cart).toEqual(cart);
    expect(state.hasCart).toBe(true);
  });

  it("presents the latest preview until the cart changes", () => {
    const state = getChatViewState([
      toolMessage("preview_order", preview, "preview-call"),
      toolMessage("add_to_cart", { cart }, "cart-change"),
    ]);

    expect(state.hasPreview).toBe(true);
    expect(state.preview).toBeNull();
    expect(state.cart).toEqual(cart);
  });

  it("restores a pending preview from persisted dynamic tool activity", () => {
    const state = getChatViewState([{
      id: "assistant-message",
      role: "assistant",
      parts: [{
        type: "dynamic-tool",
        toolName: "preview_order",
        toolCallId: "preview-call",
        state: "output-available",
        input: {},
        output: preview,
      }],
    }]);

    expect(state.preview).toEqual(preview);
  });

  it("preserves a server-calculated profile-budget warning in the preview", () => {
    const warningPreview = {
      ...preview,
      profileBudget: 400,
      exceedsProfileBudget: true,
    };
    const state = getChatViewState([
      toolMessage("preview_order", warningPreview, "preview-call"),
    ]);

    expect(state.preview).toMatchObject({
      profileBudget: 400,
      exceedsProfileBudget: true,
    });
  });

  it("clears the preview and cart after a successful order", () => {
    const state = getChatViewState([
      toolMessage("preview_order", preview, "preview-call"),
      toolMessage("place_order", { id: "O001", status: "PLACED" }, "order-call"),
    ]);

    expect(state.preview).toBeNull();
    expect(state.cart).toEqual({ restaurantId: null, items: [], total: 0 });
  });

  it("keeps the cart visible when placement returns a service error", () => {
    const state = getChatViewState([
      toolMessage("view_cart", { cart }, "cart-call"),
      toolMessage("preview_order", preview, "preview-call"),
      toolMessage("place_order", { error: "Confirmation expired." }, "order-call"),
    ]);

    expect(state.preview).toBeNull();
    expect(state.cart).toEqual(cart);
  });

  it("keeps the preview visible when the server is waiting for another approval", () => {
    const state = getChatViewState([
      toolMessage("preview_order", preview, "preview-call"),
      toolMessage(
        "place_order",
        { error: "A separate approval is required.", awaitingUserApproval: true },
        "order-call",
      ),
    ]);

    expect(state.preview).toEqual(preview);
  });
});
