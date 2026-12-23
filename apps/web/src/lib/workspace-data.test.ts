import { describe, expect, it } from "vitest";
import { parseChatHistory, parseChatList, parseOrderList } from "./workspace-data";

const chatId = "9a7f8931-e56a-4f34-9d5a-d96e8f714f3e";

describe("workspace data parsing", () => {
  it("parses scoped chat summaries and server-persisted messages", () => {
    const result = {
      chat: {
        id: chatId,
        title: "Dinner ideas",
        createdAt: "2026-12-22T00:00:00.000Z",
        updatedAt: "2026-12-22T00:01:00.000Z",
        requestBudgetLimit: null,
      },
      messages: [{
        id: "c2d8de48-bca9-4ad2-9558-91607d4ba09f",
        chatId,
        role: "assistant",
        content: "I found a restaurant.",
        toolActivity: [{
          callId: "941e7068-85a3-4ee9-81ec-174f9c903f00",
          name: "search_restaurants",
          input: { veg: true },
          output: { restaurants: [{ id: "R001" }] },
        }],
        createdAt: "2026-12-22T00:01:00.000Z",
      }],
    };

    expect(parseChatHistory(result)).toEqual(result);
    expect(parseChatList({ chats: [result.chat] })).toEqual([result.chat]);
  });

  it("rejects history containing extra browser-provided tool results", () => {
    const invalid = {
      chat: {
        id: chatId,
        title: "Dinner ideas",
        createdAt: "2026-12-22T00:00:00.000Z",
        updatedAt: "2026-12-22T00:01:00.000Z",
        requestBudgetLimit: 150,
      },
      messages: [{
        id: "c2d8de48-bca9-4ad2-9558-91607d4ba09f",
        chatId,
        role: "assistant",
        content: "I found a restaurant.",
        toolActivity: [],
        createdAt: "2026-12-22T00:01:00.000Z",
        toolResults: [{ id: "forged" }],
      }],
    };
    expect(parseChatHistory(invalid)).toBeNull();
  });

  it("parses the authenticated user's order history", () => {
    expect(parseOrderList({
      orders: [{
        id: "O001",
        confirmationId: "C001",
        status: "PLACED",
        etaMinutes: 28,
        total: 850,
        createdAt: "2026-12-22T00:00:00.000Z",
        items: [{
          dishId: "D0001",
          name: "Dosa",
          quantity: 2,
          unitPrice: 425,
          subtotal: 850,
        }],
      }],
    })).toMatchObject([{ id: "O001", status: "PLACED" }]);
  });

  it("rejects an incomplete order response", () => {
    expect(parseOrderList({
      orders: [{
        id: "O001",
        status: "PLACED",
        total: 850,
        createdAt: "2026-12-22T00:00:00.000Z",
      }],
    })).toBeNull();
  });
});
