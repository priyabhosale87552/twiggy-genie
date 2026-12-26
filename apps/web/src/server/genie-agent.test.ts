import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import { unsupportedDishDescription } from "./dish-claims";
import { ApprovalLedger } from "./approval-ledger";
import {
  catalogOnlyGenieTools,
  createGenieTools,
  streamGenieTurn,
  type GenieMcpClient,
  type McpToolResult,
  type ServerToolActivity,
} from "./genie-agent";
import { previewAfterCartChange } from "./order-confirmation";
import { trustedSearchFiltersFromUserMessages } from "./trusted-search-filters";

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

describe("tool access by request intent", () => {
  it("exposes only catalog tools when no dish has been named or selected", async () => {
    const tools = catalogOnlyGenieTools(await createGenieTools(createMcpClient(), new ApprovalLedger()));

    expect(Object.keys(tools).sort()).toEqual(["get_menu", "search_restaurants"]);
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
  it("swaps a paneer item for a safe lower-spice dish at the same restaurant, previews, and voids the old approval", async () => {
    const ledger = new ApprovalLedger();
    ledger.recordPreview("old-preview", 420);
    ledger.beginUserMessage("swap the paneer for something less spicy");
    const cart = new Map<string, number>([["D-PANEER", 1]]);
    const activities: ServerToolActivity[] = [];
    const mcp = createMcpClient();
    mcp.callTool.mockImplementation(async ({ name, arguments: args }): Promise<McpToolResult> => {
      if (name === "get_menu") {
        return { structuredContent: { restaurant: { id: "R001" }, dishes: [
          { id: "D-PANEER", name: "Paneer Tikka", veg_type: "veg", spice_level: 4, allergens: [], price: 420 },
          { id: "D-LOW", name: "Paneer Malai Tikka", veg_type: "veg", spice_level: 1, allergens: [], price: 380 },
          { id: "D-UNSAFE", name: "Chicken Tikka", veg_type: "nonveg", spice_level: 1, allergens: [], price: 360 },
        ] }, content: [] };
      }
      if (name === "add_to_cart") {
        const dishId = String(args.dishId);
        const quantity = Number(args.quantity);
        if (dishId === "D-UNSAFE") return { isError: true, content: [{ type: "text", text: "Unsafe dish." }] };
        if (quantity === 0) cart.delete(dishId);
        else cart.set(dishId, quantity);
        return { structuredContent: { cart: { items: [...cart.keys()].map((id) => ({ dishId: id })) } }, content: [] };
      }
      if (name === "view_cart") {
        return { structuredContent: { cart: { items: [...cart.keys()].map((id) => ({ dishId: id })) } }, content: [] };
      }
      if (name === "preview_order") {
        return { structuredContent: {
          confirmationId: "new-preview", cartRevision: 8, total: 380, etaMinutes: 22,
          expiresAt: new Date(Date.now() + 60_000).toISOString(), requiresHighValueConfirmation: false,
          profileBudget: null, exceedsProfileBudget: false,
          items: [{ dishId: "D-LOW", name: "Paneer Malai Tikka", quantity: 1, unitPrice: 380, subtotal: 380 }],
        }, content: [] };
      }
      return { structuredContent: { orderId: "O1" }, content: [] };
    });

    const tools = await createGenieTools(mcp, ledger, (activity) => activities.push(activity), { dishName: "sweet" });
    const model = new MockLanguageModelV4({ doStream: [
      toolCallStream("get_menu", { restaurantId: "R001" }),
      toolCallStream("add_to_cart", { dishId: "D-LOW", quantity: 1 }),
      toolCallStream("add_to_cart", { dishId: "D-PANEER", quantity: 0 }),
      textStream("Swapped in Paneer Malai Tikka from the same restaurant with lower spice.") ,
    ] });
    const result = await streamGenieTurn({
      model,
      messages: [{ role: "user", content: "swap the paneer for something less spicy" }],
      mcp,
      ledger,
      tools,
    });
    await result.steps;
    const swapPreview = await previewAfterCartChange(ledger, mcp, activities);

    expect([...cart.entries()]).toEqual([["D-LOW", 1]]);
    expect(mcp.callTool).toHaveBeenCalledWith({ name: "get_menu", arguments: { restaurantId: "R001" } });
    expect(mcp.callTool).toHaveBeenCalledWith({ name: "add_to_cart", arguments: { dishId: "D-LOW", quantity: 1 } });
    expect(mcp.callTool).toHaveBeenCalledWith({ name: "add_to_cart", arguments: { dishId: "D-PANEER", quantity: 0 } });
    expect(swapPreview).toMatchObject({ name: "preview_order", output: { confirmationId: "new-preview" } });
    expect(ledger.getPendingPreview()?.confirmationId).toBe("new-preview");

    ledger.beginUserMessage("yes");
    const staleApprovalModel = new MockLanguageModelV4({ doStream: [
      toolCallStream("place_order", { confirmationId: "old-preview" }),
      textStream("Please approve the latest preview.") ,
    ] });
    const staleAttempt = await streamGenieTurn({
      model: staleApprovalModel,
      messages: [{ role: "user", content: "yes" }],
      mcp,
      ledger,
      tools,
    });
    await staleAttempt.steps;
    expect(mcp.callTool).not.toHaveBeenCalledWith(
      expect.objectContaining({ name: "place_order" }),
    );
  });

  it("asks one question and leaves the cart untouched when the restaurant has no safe lower-spice option", async () => {
    const ledger = new ApprovalLedger();
    const mcp = createMcpClient();
    mcp.callTool.mockImplementation(async ({ name }): Promise<McpToolResult> => name === "get_menu"
      ? { structuredContent: { restaurant: { id: "R001" }, dishes: [
        { id: "D-PANEER", name: "Paneer Tikka", veg_type: "veg", spice_level: 4, allergens: [], price: 420 },
        { id: "D-HOT", name: "Paneer Pepper Tikka", veg_type: "veg", spice_level: 5, allergens: [], price: 400 },
      ] }, content: [] }
      : { structuredContent: {}, content: [] });
    const tools = await createGenieTools(mcp, ledger);
    const model = new MockLanguageModelV4({ doStream: [
      toolCallStream("get_menu", { restaurantId: "R001" }),
      textStream("I couldn't find a safe lower-spice option at this restaurant. Would you like me to check another one?") ,
    ] });
    const result = await streamGenieTurn({
      model,
      messages: [{ role: "user", content: "swap the paneer for something less spicy" }],
      mcp,
      ledger,
      tools,
    });
    const steps = await result.steps;

    expect(mcp.callTool).toHaveBeenCalledTimes(1);
    expect(steps.at(-1)?.text).toContain("Would you like me to check another one?");
    expect((steps.at(-1)?.text.match(/\?/g) ?? []).length).toBe(1);
    expect(ledger.getPendingPreview()).toBeNull();
  });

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

  it("applies the stated budget to dish search results in code", async () => {
    const ledger = new ApprovalLedger();
    ledger.setRequestBudgetLimit(300);
    const mcp = createMcpClient();
    const tools = await createGenieTools(mcp, ledger, undefined, trustedSearchFiltersFromUserMessages([
      { role: "user", content: "mujhe paneer chahiye, 300 se kam" },
    ]));
    const model = new MockLanguageModelV4({
      doStream: [
        toolCallStream("search_restaurants", { dishName: "paneer" }),
        textStream("Here are safe options."),
      ],
    });

    const result = await streamGenieTurn({
      model,
      messages: [{ role: "user", content: "mujhe paneer chahiye, 300 se kam" }],
      mcp,
      ledger,
      tools,
    });
    await result.steps;

    expect(mcp.callTool).toHaveBeenCalledWith({
      name: "search_restaurants",
      arguments: { dishName: "paneer", maxPrice: 300 },
    });
  });

  it.each([["do idli", 2], ["teen samosa", 3], ["2 dosa", 2]] as const)(
    "enforces the count in %s when adding to cart",
    async (text, quantity) => {
      const ledger = new ApprovalLedger();
      ledger.setRequestQuantity(quantity);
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
        messages: [{ role: "user", content: text }],
        mcp,
        ledger,
        tools,
      });
      await result.steps;

      expect(mcp.callTool).toHaveBeenCalledWith({
        name: "add_to_cart",
        arguments: { dishId: "D0001", quantity },
      });
    },
  );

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

describe("model step timeout", () => {
  it("aborts a stalled model call and uses the failure callback", async () => {
    const mcp = createMcpClient();
    const ledger = new ApprovalLedger();
    const failure = vi.fn(async () => undefined);
    const model = new MockLanguageModelV4({
      doStream: ({ abortSignal }) => new Promise((_, reject) => {
        abortSignal?.addEventListener("abort", () => reject(abortSignal.reason), { once: true });
      }),
    });
    const result = await streamGenieTurn({
      model,
      messages: [{ role: "user", content: "show me spicy food" }],
      mcp,
      ledger,
      tools: await createGenieTools(mcp, ledger),
      modelCallTimeoutMs: 5,
      totalBudgetMs: 100,
      requestId: "model-timeout-test",
      onStreamFailure: failure,
    });

    await result.consumeStream();

    expect(failure).toHaveBeenCalledOnce();
    expect(mcp.close).toHaveBeenCalledOnce();
  });
});

describe("model tool argument normalization", () => {
  it("rewrites a model's literal sweet search into real dessert-family names", async () => {
    const mcp = createMcpClient();
    const ledger = new ApprovalLedger();
    const tools = await createGenieTools(mcp, ledger, undefined, { dishName: "Gulab Jamun, Rasmalai, Fruit Custard, Chocolate Brownie, Peanut Chikki" });
    const model = new MockLanguageModelV4({ doStream: [
      toolCallStream("search_restaurants", { dishName: "sweet" }),
      textStream("Here are options."),
    ] });
    const result = await streamGenieTurn({
      model, messages: [{ role: "user", content: "something sweet" }], mcp, ledger, tools,
    });
    await result.steps;

    expect(mcp.callTool).toHaveBeenCalledWith({
      name: "search_restaurants",
      arguments: { dishName: "Gulab Jamun, Rasmalai, Fruit Custard, Chocolate Brownie, Peanut Chikki" },
    });
  });

  it("drops null and blank optional search filters before calling MCP", async () => {
    const mcp = createMcpClient();
    const ledger = new ApprovalLedger();
    const tools = await createGenieTools(mcp, ledger);
    const model = new MockLanguageModelV4({ doStream: [
      toolCallStream("search_restaurants", {
        cuisine: null,
        dishName: "",
        veg: null,
        minPrice: null,
        maxPrice: null,
        minRating: null,
        maxSpiceLevel: null,
        minSpiceLevel: null,
        maxEtaMinutes: null,
      }),
      textStream("I checked the available options."),
    ] });

    const result = await streamGenieTurn({
      model,
      messages: [{ role: "user", content: "show me some food" }],
      mcp,
      ledger,
      tools,
    });
    await result.steps;

    expect(mcp.callTool).toHaveBeenCalledWith({ name: "search_restaurants", arguments: {} });
  });

  it("does not repeat a zero-result family search under an alias in the same turn", async () => {
    const mcp = createMcpClient();
    mcp.callTool.mockResolvedValue({
      structuredContent: {
        restaurants: [], matchingDishes: [], suggestions: [], blockedDishes: [],
        dishSearchStatus: "no_match", hasNearMatches: false, message: "No safe dishes.",
      },
      content: [],
    });
    const ledger = new ApprovalLedger();
    const activities: ServerToolActivity[] = [];
    const tools = await createGenieTools(mcp, ledger, (activity) => activities.push(activity), { dishName: "sweet" });
    const model = new MockLanguageModelV4({ doStream: [
      toolCallStream("search_restaurants", { dishName: "sweet" }),
      toolCallStream("search_restaurants", { dishName: "dessert" }),
      textStream("I found no results for that family."),
    ] });

    const result = await streamGenieTurn({
      model,
      messages: [{ role: "user", content: "something sweet" }],
      mcp,
      ledger,
      tools,
    });
    await result.steps;

    expect(mcp.callTool).toHaveBeenCalledTimes(1);
    expect(activities.filter((activity) => activity.name === "search_restaurants")).toHaveLength(2);
    expect(activities.at(-1)?.output).toMatchObject({ error: expect.stringContaining("already returned no results") });
  });

  it("drops invented filters, retries an empty result once, and reports relaxed filters", async () => {
    const mcp = createMcpClient();
    mcp.callTool.mockResolvedValue({
      structuredContent: { restaurants: [], matchingDishes: [], suggestions: [] },
      content: [],
    });
    const ledger = new ApprovalLedger();
    const activities: ServerToolActivity[] = [];
    const tools = await createGenieTools(mcp, ledger, (activity) => activities.push(activity), {
      minSpiceLevel: 3,
    });
    const model = new MockLanguageModelV4({ doStream: [
      toolCallStream("search_restaurants", {
        cuisine: "", maxPrice: 5, minRating: 3, maxEtaMinutes: 60,
        minSpiceLevel: 0, veg: false,
      }),
      textStream("I relaxed the filters and retried."),
    ] });
    const result = await streamGenieTurn({
      model,
      messages: [{ role: "user", content: "order something spicy" }],
      mcp, ledger, tools,
    });
    await result.steps;

    expect(mcp.callTool).toHaveBeenCalledTimes(2);
    expect(mcp.callTool).toHaveBeenNthCalledWith(1, {
      name: "search_restaurants", arguments: { minSpiceLevel: 3 },
    });
    expect(mcp.callTool).toHaveBeenNthCalledWith(2, {
      name: "search_restaurants", arguments: { minSpiceLevel: 3 },
    });
    expect(activities.at(-1)?.relaxedFilters).toEqual(["veg", "maxPrice", "minRating", "maxEtaMinutes"]);
  });

  it.each([
    ["get_menu", { restaurantId: "R001", minSpiceLevel: null }, { restaurantId: "R001" }],
    ["get_menu", { restaurantId: "R001", budgetLimit: null }, { restaurantId: "R001" }],
    ["add_to_cart", { restaurantId: null, dishId: "D0001", quantity: 1 }, { dishId: "D0001", quantity: 1 }],
  ] as const)("removes null optional arguments from %s calls", async (toolName, modelInput, expectedArguments) => {
    const mcp = createMcpClient();
    const ledger = new ApprovalLedger();
    const tools = await createGenieTools(mcp, ledger);
    const model = new MockLanguageModelV4({ doStream: [
      toolCallStream(toolName, modelInput as unknown as Record<string, unknown>),
      textStream("Done."),
    ] });

    const result = await streamGenieTurn({
      model,
      messages: [{ role: "user", content: "show me the menu" }],
      mcp,
      ledger,
      tools,
    });
    await result.steps;

    expect(mcp.callTool).toHaveBeenCalledWith({ name: toolName, arguments: expectedArguments });
  });

  it("stops a multi-tool turn after six steps", async () => {
    const mcp = createMcpClient();
    const ledger = new ApprovalLedger();
    const tools = await createGenieTools(mcp, ledger);
    const model = new MockLanguageModelV4({ doStream: [
      ...Array.from({ length: 8 }, () => toolCallStream("view_cart", {})),
      textStream("Here is the current cart."),
    ] });

    const result = await streamGenieTurn({
      model,
      messages: [{ role: "user", content: "Find something spicy and affordable." }],
      mcp,
      ledger,
      tools,
    });
    const steps = await result.steps;

    expect(mcp.callTool).toHaveBeenCalledTimes(6);
    expect(steps).toHaveLength(6);
  });
});
