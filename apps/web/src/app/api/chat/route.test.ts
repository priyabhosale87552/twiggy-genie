import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  savedAssistant: vi.fn(),
  streamedText: "Kadai Paneer (Regular) is a huge serving.",
  searchInput: {} as unknown,
  searchOutput: undefined as unknown,
  recordTool: undefined as undefined | ((activity: unknown) => void),
  storedMessages: [] as unknown[],
  toolCalls: [] as Array<{ name: string; arguments: Record<string, unknown> }>,
  toolResult: undefined as unknown,
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "test-token" }) }) }));
vi.mock("../../../server/genie-model", () => ({
  resolveGenieModelConfiguration: () => ({ ok: true, provider: "mock", modelConfigured: true, apiKeyConfigured: true }),
  createGenieLanguageModel: () => ({}),
}));
vi.mock("../../../server/chat-storage", () => ({
  loadPersistedChat: async () => ({ chat: { requestBudgetLimit: null }, messages: mocks.storedMessages }),
  saveUserChatMessage: async (_url: string, _token: string, _chat: string, content: string) => ({ content, requestBudgetLimit: null }),
  saveAssistantChatMessage: async (...args: unknown[]) => { mocks.savedAssistant(...args); return {}; },
}));
vi.mock("../../../server/approval-ledger", () => ({
  getApprovalLedger: () => ({
    setRequestBudgetLimit() {}, setRequestQuantity() {}, setRequestMinSpiceLevel() {}, beginUserMessage() {},
    hasAskedClarification: () => false, getRequestQuantity: () => null, getRequestBudgetLimit: () => null,
    recordCartChange() {},
  }),
}));
vi.mock("../../../server/mcp-client", () => ({
  createAuthenticatedMcpClient: () => ({
    client: {
      connect: async () => {}, close: async () => {}, listTools: async () => ({ tools: [] }),
      callTool: async (input: { name: string; arguments: Record<string, unknown> }) => {
        mocks.toolCalls.push(input);
        return mocks.toolResult ?? { structuredContent: { cart: { total: 120 } }, content: [] };
      },
    },
    transport: {},
  }),
}));
vi.mock("../../../server/genie-agent", () => ({
  createGenieTools: async (_mcp: unknown, _ledger: unknown, record: (activity: unknown) => void) => {
    mocks.recordTool = record;
    return {};
  },
  streamGenieTurn: async (input: { onTurnFinish: (value: { text: string }) => Promise<void> }) => {
    mocks.recordTool?.({
      callId: "c1", name: "search_restaurants", input: mocks.searchInput,
      output: mocks.searchOutput ?? { matchingDishes: [{ name: "Kadai Paneer (Regular)", price: 250, etaMinutes: 20 }] },
    });
    await input.onTurnFinish({ text: mocks.streamedText });
    return { toUIMessageStreamResponse: () => new Response([
      "data: {\"type\":\"text-start\",\"id\":\"t1\"}\n\n",
      `data: ${JSON.stringify({ type: "text-delta", id: "t1", delta: mocks.streamedText })}\n\n`,
      "data: {\"type\":\"text-end\",\"id\":\"t1\"}\n\n",
    ].join("")) };
  },
}));
vi.mock("../../../server/order-confirmation", () => ({ previewAfterCartChange: async () => null }));

import { POST } from "./route.js";

describe("chat route dish claim safety", () => {
  beforeEach(() => {
    mocks.savedAssistant.mockClear();
    mocks.recordTool = undefined;
    mocks.streamedText = "Kadai Paneer (Regular) is a huge serving.";
    mocks.searchInput = {};
    mocks.searchOutput = undefined;
    mocks.storedMessages = [];
    mocks.toolCalls = [];
    mocks.toolResult = undefined;
  });

  it("replaces unsupported variant claims in the real chat route response", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const response = await POST(new Request("http://local/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text: "show paneer" }),
      }));
      const body = await response.text();
      expect(response.status).toBe(200);
      expect(body).not.toContain("huge serving");
      expect(mocks.savedAssistant).toHaveBeenCalledWith(
        "http://127.0.0.1:3000", "test-token", "00000000-0000-4000-8000-000000000001",
        expect.stringContaining("Available dish options"), [expect.objectContaining({ name: "search_restaurants" })],
      );
      expect(warning).toHaveBeenCalledWith(expect.stringContaining("replaced unsupported dish claim"));
    } finally {
      warning.mockRestore();
    }
  });

  it.each([404, 500])("continues the chat without memory when the memory endpoint returns %s", async (statusCode) => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("{}", { status: statusCode }),
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await POST(new Request("http://local/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text: "my usual" }),
      }));
      const body = await response.text();
      expect(response.status).toBe(200);
      expect(body).toContain("I couldn't load your history right now.");
      expect(mocks.savedAssistant).toHaveBeenCalledWith(
        "http://127.0.0.1:3000", "test-token", "00000000-0000-4000-8000-000000000001",
        expect.stringContaining("I couldn't load your history right now."), expect.any(Array),
      );
      expect(logged).toHaveBeenCalledWith(expect.stringContaining("[preference memory lookup]"));
      expect(body).not.toContain("test-token");
    } finally {
      fetchMock.mockRestore();
      logged.mockRestore();
    }
  });

  it("does not surface or request memory for an unrelated chat request", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    try {
      const response = await POST(new Request("http://local/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text: "show paneer" }),
      }));
      const body = await response.text();
      expect(response.status).toBe(200);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(body).not.toContain("I couldn't load your history right now");
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("builds unavailable dish replies from same-family search data in the chat route", async () => {
    mocks.streamedText = "I could not find that dish.";
    mocks.searchInput = { dishName: "laddu" };
    mocks.searchOutput = {
      dishSearchStatus: "no_match",
      hasNearMatches: false,
      message: "No exact or near dish-name match; safe dishes from the same family are suggested below.",
      suggestions: [{ name: "Gulab Jamun", price: 100, etaMinutes: 20 }],
    };
    const response = await POST(new Request("http://local/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text: "order laddu" }),
    }));
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain("laddu isn't available in your city");
    expect(body).toContain("Gulab Jamun — ₹100, 20 min ETA");
    expect(mocks.savedAssistant).toHaveBeenCalledWith(
      "http://127.0.0.1:3000", "test-token", "00000000-0000-4000-8000-000000000001",
      expect.stringContaining("Gulab Jamun — ₹100, 20 min ETA"), expect.any(Array),
    );
  });

  it("maps a numeric reply to the persisted dish id and restaurant in code", async () => {
    mocks.storedMessages = [{
      role: "assistant",
      content: "Choose a dish by number.",
      toolActivity: [{
        callId: "11111111-1111-4111-8111-111111111111",
        name: "dish_choices",
        input: {},
        output: { choices: [{
          position: 15, dishId: "D1515", restaurantId: "R15", restaurantName: "Fifteen Cafe",
          name: "Spicy Dal", price: 280, spiceLevel: 4,
        }] },
      }],
    }];
    const response = await POST(new Request("http://local/api/chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text: "15" }),
    }));
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(mocks.toolCalls[0]).toMatchObject({
      name: "add_to_cart",
      arguments: { dishId: "D1515", restaurantId: "R15", quantity: 1 },
    });
    expect(body).toContain("Added Spicy Dal x1");
  });

  it("reports the add tool's real failure and never searches for another dish", async () => {
    mocks.storedMessages = [{
      role: "assistant", content: "Choose a dish by number.", toolActivity: [{
        callId: "11111111-1111-4111-8111-111111111111", name: "dish_choices", input: {},
        output: { choices: [{
          position: 15, dishId: "D1515", restaurantId: "R15", restaurantName: "Fifteen Cafe",
          name: "Spicy Dal", price: 280,
        }] },
      }],
    }];
    mocks.toolResult = { isError: true, content: [{ type: "text", text: "Restaurant is unavailable for this user." }] };
    const response = await POST(new Request("http://local/api/chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text: "15" }),
    }));
    const body = await response.text();

    expect(body).toContain("I couldn't add Spicy Dal: Restaurant is unavailable for this user.");
    expect(mocks.toolCalls.map((call) => call.name)).toEqual(["add_to_cart"]);
  });
});
