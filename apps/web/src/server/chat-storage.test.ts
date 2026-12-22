import { afterEach, describe, expect, it, vi } from "vitest";
import { saveUserChatMessage } from "./chat-storage";

const chatId = "9a7f8931-e56a-4f34-9d5a-d96e8f714f3e";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("persisted chat request budgets", () => {
  it("sends the parsed limit to the server and returns the effective persisted limit", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      message: {
        id: "c2d8de48-bca9-4ad2-9558-91607d4ba09f",
        chatId,
        role: "user",
        content: "under 150",
        toolActivity: [],
        createdAt: "2026-12-22T00:01:00.000Z",
      },
      requestBudgetLimit: 150,
    }), {
      status: 201,
      headers: { "content-type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await saveUserChatMessage(
      "http://localhost:3000",
      "server-token",
      chatId,
      "under 150",
      150,
    );

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      content: "under 150",
      requestBudgetLimit: 150,
    });
    expect(result.requestBudgetLimit).toBe(150);
  });
});
