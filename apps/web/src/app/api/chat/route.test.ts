import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  savedAssistant: vi.fn(),
  streamedText: "Kadai Paneer (Regular) is a huge serving.",
  searchInput: {} as unknown,
  searchOutput: undefined as unknown,
  recordTool: undefined as undefined | ((activity: unknown) => void),
  modelToolNames: [] as string[],
  storedMessages: [] as unknown[],
  toolCalls: [] as Array<{ name: string; arguments: Record<string, unknown> }>,
  toolResult: undefined as unknown,
  toolResults: [] as unknown[],
  skipToolActivity: false,
  omitTextDelta: false,
  streamFailure: null as Error | null,
  consumeStream: vi.fn(),
  deferTurnFinish: false,
  afterCallback: undefined as undefined | (() => Promise<void>),
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "test-token" }) }) }));
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    after: (callback: () => void | Promise<void>) => {
      mocks.afterCallback = async () => { await callback(); };
    },
  };
});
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
        return mocks.toolResults.shift() as never ?? mocks.toolResult ?? { structuredContent: { cart: { total: 120 } }, content: [] };
      },
    },
    transport: {},
  }),
}));
vi.mock("../../../server/genie-agent", () => ({
  catalogOnlyGenieTools: (tools: Record<string, unknown>) => ({
    search_restaurants: tools.search_restaurants,
    get_menu: tools.get_menu,
  }),
  createGenieTools: async (
    _mcp: unknown,
    _ledger: unknown,
    record: (activity: unknown) => void,
    _filters: unknown,
  ) => {
    mocks.recordTool = record;
    const allTools = {
      search_restaurants: {}, get_menu: {}, add_to_cart: {}, view_cart: {},
      preview_order: {}, place_order: {}, track_order: {}, cancel_order: {},
    };
    return allTools;
  },
  streamGenieTurn: async (input: {
    onTurnFinish: (value: { text: string }) => Promise<void>;
    onStreamFailure?: (error: unknown) => Promise<void>;
    tools?: Record<string, unknown>;
  }) => {
    mocks.modelToolNames = Object.keys(input.tools ?? {});
    if (!mocks.skipToolActivity) {
      mocks.recordTool?.({
        callId: "c1", name: "search_restaurants", input: mocks.searchInput,
        output: mocks.searchOutput ?? { matchingDishes: [{ name: "Kadai Paneer (Regular)", price: 250, etaMinutes: 20 }] },
      });
    }
    if (mocks.streamFailure) await input.onStreamFailure?.(mocks.streamFailure);
    else if (!mocks.deferTurnFinish) await input.onTurnFinish({ text: mocks.streamedText });
    return {
      consumeStream: () => {
        mocks.consumeStream();
        if (!mocks.deferTurnFinish || mocks.streamFailure) return Promise.resolve();
        return new Promise<void>((resolve) => {
          setTimeout(() => void input.onTurnFinish({ text: mocks.streamedText }).then(resolve), 10);
        });
      },
      toUIMessageStreamResponse: () => new Response([
      ...(mocks.omitTextDelta ? [] : [
        "data: {\"type\":\"text-start\",\"id\":\"t1\"}\n\n",
        `data: ${JSON.stringify({ type: "text-delta", id: "t1", delta: mocks.streamedText })}\n\n`,
        "data: {\"type\":\"text-end\",\"id\":\"t1\"}\n\n",
      ]),
      "data: {\"type\":\"finish\",\"finishReason\":\"stop\"}\n\n",
    ].join("")),
    };
  },
}));
vi.mock("../../../server/order-confirmation", () => ({ previewAfterCartChange: async () => null }));

import { POST } from "./route";

describe("chat route dish claim safety", () => {
  beforeEach(() => {
    mocks.savedAssistant.mockClear();
    mocks.recordTool = undefined;
    mocks.modelToolNames = [];
    mocks.streamedText = "Kadai Paneer (Regular) is a huge serving.";
    mocks.searchInput = {};
    mocks.searchOutput = undefined;
    mocks.storedMessages = [];
    mocks.toolCalls = [];
    mocks.toolResult = undefined;
    mocks.toolResults = [];
    mocks.skipToolActivity = false;
    mocks.omitTextDelta = false;
    mocks.streamFailure = null;
    mocks.consumeStream.mockClear();
    mocks.deferTurnFinish = false;
    mocks.afterCallback = undefined;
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
        expect.stringContaining("Available dish options"), expect.arrayContaining([expect.objectContaining({ name: "search_restaurants" })]),
        expect.objectContaining({ requestId: expect.any(String) }),
      );
      expect(warning).toHaveBeenCalledWith(expect.stringContaining("replaced unsupported dish claim"));
    } finally {
      warning.mockRestore();
    }
  });

  it("keeps a normal order reply visible when persistence finishes after the response starts", async () => {
    mocks.deferTurnFinish = true;
    mocks.streamedText = "I found Kadai Paneer for you.";
    const response = await POST(new Request("http://local/api/chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text: "order kadai paneer" }),
    }));
    const body = await response.text();

    expect(body).toContain("I found Kadai Paneer for you.");
    expect(body).not.toContain('"delta":""');
    expect(mocks.savedAssistant).toHaveBeenCalledWith(
      "http://127.0.0.1:3000", "test-token", "00000000-0000-4000-8000-000000000001",
      "I found Kadai Paneer for you.", expect.any(Array),
      expect.objectContaining({ requestId: expect.any(String) }),
    );
  });

  it("uses a tool-result summary when the final model reply is empty", async () => {
    mocks.omitTextDelta = true;
    mocks.streamedText = "";
    mocks.searchOutput = { matchingDishes: [
      { name: "Kadai Paneer (Regular)", price: 250, etaMinutes: 20 },
    ] };
    const response = await POST(new Request("http://local/api/chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text: "order kadai paneer" }),
    }));
    const body = await response.text();

    expect(body).toContain("Available dish options:");
    expect(body).toContain("Kadai Paneer (Regular)");
    expect(body).toContain("250");
    expect(body).toContain("20 min ETA");
    expect(body).not.toContain('"delta":""');
  });

  it("persists a non-empty fallback when a model stream fails before producing text or tool activity", async () => {
    mocks.streamedText = "";
    mocks.skipToolActivity = true;
    mocks.omitTextDelta = true;
    const response = await POST(new Request("http://local/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text: "show me food" }),
    }));
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain("I couldn't find safe options for that request. Which dish or food goal should I search for?");
    expect(mocks.savedAssistant).toHaveBeenCalledWith(
      "http://127.0.0.1:3000", "test-token", "00000000-0000-4000-8000-000000000001",
      "I couldn't find safe options for that request. Which dish or food goal should I search for?", expect.any(Array),
      expect.objectContaining({ requestId: expect.any(String) }),
    );
  });

  it("persists tool-backed fallback text when the provider fails after tool results", async () => {
    mocks.searchOutput = { matchingDishes: [
      { name: "Spicy Paneer", price: 280, etaMinutes: 24, spiceLevel: 4 },
    ] };
    mocks.streamFailure = new Error("ProviderStreamFailure: socket closed");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await POST(new Request("http://local/api/chat", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text: "order something spicy" }),
      }));
      await response.text();

      expect(response.headers.get("x-request-id")).toBeTruthy();
      const savedReply = mocks.savedAssistant.mock.calls.at(-1)?.[3] as string;
      expect(savedReply).toContain("Spicy Paneer");
      expect(savedReply).toContain("24 min ETA");
      expect(logged).toHaveBeenCalledWith(expect.stringContaining("genie fallback after stream failure requestId="));
    } finally {
      logged.mockRestore();
    }
  });

  it("starts a server-side stream consumer so a response disconnect cannot cancel completion", async () => {
    mocks.deferTurnFinish = true;
    const response = await POST(new Request("http://local/api/chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text: "order something spicy" }),
    }));

    expect(mocks.consumeStream).toHaveBeenCalled();
    await response.body?.cancel("phone disconnected");
    expect(mocks.afterCallback).toBeDefined();
    await mocks.afterCallback?.();
    expect(mocks.savedAssistant).toHaveBeenCalled();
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
        expect.objectContaining({ requestId: expect.any(String) }),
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
    expect(body).toContain("laddu is not available here");
    expect(body).toContain("Gulab Jamun - Rs 100, 20 min ETA");
    expect(mocks.savedAssistant).toHaveBeenCalledWith(
      "http://127.0.0.1:3000", "test-token", "00000000-0000-4000-8000-000000000001",
      expect.stringContaining("Gulab Jamun - Rs 100, 20 min ETA"), expect.any(Array),
      expect.objectContaining({ requestId: expect.any(String) }),
    );
  });

  it("keeps the unavailable-dish explanation when safe suggestions also form selectable choices", async () => {
    mocks.streamedText = "Here are some options.";
    mocks.searchInput = { dishName: "Paneer Biryani" };
    mocks.searchOutput = {
      dishSearchStatus: "no_match",
      hasNearMatches: false,
      message: "No exact or near dish-name match; safe dishes from the same family are suggested below.",
      suggestions: [{
        dishId: "D0407", restaurantId: "R0004", restaurantName: "Mumbai Kitchen",
        name: "Kadai Paneer", price: 280, etaMinutes: 24,
      }],
    };
    const response = await POST(new Request("http://local/api/chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text: "order Paneer Biryani" }),
    }));
    const body = await response.text();

    expect(body).toContain("Paneer Biryani is not available here");
    expect(body).toContain("Kadai Paneer");
    expect(body).not.toContain("Here are safe available options");
  });

  it("only lists safe choices for a preference-only request without enabling cart tools", async () => {
    mocks.streamedText = "I found a suitable lunch.";
    mocks.searchOutput = { matchingDishes: [
      { dishId: "D1", restaurantId: "R1", restaurantName: "One", name: "Spicy Dish", price: 200, etaMinutes: 20, spiceLevel: 4 },
      { dishId: "D2", restaurantId: "R1", restaurantName: "One", name: "Mild Dish", price: 220, etaMinutes: 20, spiceLevel: 1 },
    ] };
    const response = await POST(new Request("http://local/api/chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text: "get me a light jain lunch" }),
    }));
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain("Which would you like?");
    expect(mocks.toolCalls.some((call) => call.name === "add_to_cart" || call.name === "preview_order")).toBe(false);
    expect(mocks.modelToolNames).toEqual(["search_restaurants", "get_menu"]);
  });

  it("searches the named dish in code before the model handles an office order", async () => {
    mocks.searchOutput = { dishSearchStatus: "no_match", hasNearMatches: false, suggestions: [] };
    const response = await POST(new Request("http://local/api/chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text: "order 10 paneer biryanis for the office" }),
    }));
    await response.text();

    expect(mocks.toolCalls).toContainEqual({ name: "search_restaurants", arguments: { dishName: "paneer biryani" } });
  });

  it("forces catalog search for a bare dish request and concrete diet/allergen goals", async () => {
    for (const text of ["chicken biryani for two", "jain food, gluten free"]) {
      mocks.toolCalls = [];
      await POST(new Request("http://local/api/chat", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text }),
      }));
      expect(mocks.toolCalls.some((call) => call.name === "search_restaurants")).toBe(true);
    }
  });

  it("applies the user's spicy goal in code and shows no more than eight dishes", async () => {
    mocks.skipToolActivity = true;
    mocks.toolResults = [
      { structuredContent: { restaurants: Array.from({ length: 4 }, (_, index) => ({ id: `R${index + 1}` })) }, content: [] },
      ...Array.from({ length: 4 }, (_, restaurantIndex) => ({
        structuredContent: {
          restaurant: { id: `R${restaurantIndex + 1}`, name: `Restaurant ${restaurantIndex + 1}` },
          dishes: Array.from({ length: 3 }, (_, dishIndex) => ({
            id: `D${restaurantIndex}-${dishIndex}`, name: `Spicy dish ${restaurantIndex}-${dishIndex}`,
            price: 180, spice_level: 3,
          })),
        }, content: [],
      })),
    ];
    const response = await POST(new Request("http://local/api/chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text: "order something spicy" }),
    }));
    const body = await response.text();

    expect(mocks.toolCalls[0]).toEqual({ name: "search_restaurants", arguments: { minSpiceLevel: 3 } });
    expect(mocks.toolCalls.filter((call) => call.name === "get_menu")).toHaveLength(4);
    expect(body).toContain("Spicy dish 0-0");
    expect(mocks.modelToolNames).toEqual(["search_restaurants", "get_menu"]);
    expect(mocks.toolCalls.some((call) => call.name === "add_to_cart" || call.name === "preview_order")).toBe(false);
    const saved = mocks.savedAssistant.mock.calls.at(-1);
    const choicesActivity = (saved?.[4] as Array<{ name: string; output?: { choices?: unknown[] } }>)
      .find((activity) => activity.name === "dish_choices");
    expect(choicesActivity?.output?.choices).toHaveLength(8);
  });

  it.each(["something sweet", "something dessert", "kuch meetha", "मीठा"])(
    "searches fresh dessert-family options and asks before adding for %s",
    async (text) => {
      mocks.streamedText = "Here are some options.";
      mocks.searchOutput = {
        dishSearchStatus: "no_match", hasNearMatches: false,
        message: "No exact or near dish-name match; safe dishes from the same family are suggested below.",
        suggestions: [
          { dishId: "DS1", restaurantId: "R1", restaurantName: "Sweet House", name: "Gulab Jamun", price: 100, etaMinutes: 22 },
          { dishId: "DS2", restaurantId: "R1", restaurantName: "Sweet House", name: "Rasmalai", price: 140, etaMinutes: 18 },
        ],
      };
      mocks.toolResult = { structuredContent: mocks.searchOutput, content: [] };
      mocks.storedMessages = [{
        role: "assistant", content: "Old list",
        toolActivity: [{ name: "dish_choices", output: { choices: [{
          position: 1, dishId: "OLD1", restaurantId: "RO", restaurantName: "Old Cafe",
          name: "Vada Pav", price: 50,
        }] } }],
      }];
      const response = await POST(new Request("http://local/api/chat", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text }),
      }));
      const body = await response.text();

      expect(mocks.toolCalls[0]).toEqual({ name: "search_restaurants", arguments: { dishName: "Gulab Jamun, Rasmalai, Fruit Custard, Chocolate Brownie, Peanut Chikki" } });
      expect(body).toContain("Here are safe options from that family:");
      expect(body).toContain("Gulab Jamun");
      expect(body).toContain("Rasmalai");
      expect(body).not.toContain("Vada Pav");
      expect(body).not.toContain("Old Cafe");
      expect(mocks.toolCalls.some((call) => call.name === "add_to_cart" || call.name === "preview_order")).toBe(false);
      expect(mocks.modelToolNames).toEqual([]);
    },
  );

  it("replies to Hi in code without creating or calling MCP tools", async () => {
    const response = await POST(new Request("http://local/api/chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text: "Hi" }),
    }));
    const body = await response.text();

    expect(body).toContain("Hi! What would you like to eat?");
    expect(mocks.toolCalls).toHaveLength(0);
    expect(mocks.savedAssistant).toHaveBeenCalledWith(
      "http://127.0.0.1:3000", "test-token", "00000000-0000-4000-8000-000000000001",
      "Hi! What would you like to eat?", [], expect.anything(),
    );
  });

  it("asks which restaurant when the user only says menu", async () => {
    const response = await POST(new Request("http://local/api/chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text: "menu" }),
    }));
    const body = await response.text();
    expect(body).toContain("Which restaurant's menu would you like?");
    expect(mocks.toolCalls).toHaveLength(0);
  });

  it("offers safe menu suggestions when Add my usual has no order history", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
      hasHistory: false, mostOrderedDishes: [], mostOrderedRestaurants: [], usualDiet: null,
      usualSpiceLevel: null, lastOrder: null, suggestion: null,
    }), { status: 200, headers: { "content-type": "application/json" } }));
    mocks.toolResults = [
      { structuredContent: { restaurants: [{ id: "R1", name: "Cafe One" }] }, content: [] },
      { structuredContent: { restaurant: { id: "R1", name: "Cafe One" }, dishes: [
        { id: "D1", name: "Safe Paneer", price: 200, spice_level: 2 },
      ] }, content: [] },
    ];
    try {
      const response = await POST(new Request("http://local/api/chat", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text: "Add my usual" }),
      }));
      const body = await response.text();
      expect(body).toContain("You don't have any order history yet");
      expect(body).toContain("Safe Paneer");
      expect(body).not.toContain("which dish");
      expect(body).toContain("Want me to add one?");
      expect(mocks.toolCalls.some((call) => call.name === "add_to_cart")).toBe(false);
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("caps safe menu prefetches for a preference-only request", async () => {
    mocks.toolResult = {
      structuredContent: { restaurants: Array.from({ length: 10 }, (_, index) => ({ id: `R${index + 1}` })) },
      content: [],
    };
    await POST(new Request("http://local/api/chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chatId: "00000000-0000-4000-8000-000000000001", text: "jain food, gluten free" }),
    }));

    expect(mocks.toolCalls.filter((call) => call.name === "get_menu")).toHaveLength(4);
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
