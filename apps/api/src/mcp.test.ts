import { once } from "node:events";
import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createApp } from "./app.js";
import {
  OrderConfirmationNotFoundError,
  type OrderStatus,
} from "./services/orders.js";
import {
  UnauthorizedTokenError,
  type AuthProfile,
  type AuthService,
} from "./services/auth.js";
import type { McpServices } from "./mcp.js";

const userToken = "a".repeat(43);
const confirmationId = "confirmation-1";
const orderId = "order-1";
const createdAt = new Date("2026-12-21T10:00:00Z");
const cart = {
  restaurantId: "R001",
  items: [{
    dishId: "D0001",
    name: "Mysore Masala Dosa",
    quantity: 1,
    unitPrice: 120,
    subtotal: 120,
  }],
  total: 120,
};
const order = {
  id: orderId,
  confirmationId,
  status: "PLACED" as OrderStatus,
  etaMinutes: 30,
  total: 120,
  createdAt,
  items: [{
    dishId: "D0001",
    name: "Mysore Masala Dosa",
    quantity: 1,
    unitPrice: 120,
    subtotal: 120,
  }],
};

function makeAuth(): AuthService {
  return {
    async signup() {
      throw new Error("Not used by MCP tests.");
    },
    async login() {
      throw new Error("Not used by MCP tests.");
    },
    async createEvalToken() {
      throw new Error("Not used by MCP tests.");
    },
    async getProfile(_userId): Promise<AuthProfile> {
      throw new Error("Not used by MCP tests.");
    },
    async updateProfile(_userId, _input): Promise<AuthProfile> {
      throw new Error("Not used by MCP tests.");
    },
    async getUserIdFromBearerToken(authorization) {
      if (authorization === `Bearer ${userToken}`) {
        return "user-a";
      }
      throw new UnauthorizedTokenError();
    },
    async logout() {
      throw new Error("Not used by MCP tests.");
    },
  };
}

function makeServices(): McpServices {
  return {
    commerce: {
      searchRestaurants: vi.fn(async (userId) => {
        expect(userId).toBe("user-a");
        return {
          restaurants: [{
            id: "R001",
            name: "Dosa House",
            city: "Bengaluru",
            cuisine: "South Indian",
            rating: 4.7,
            price_band: 2,
            eta_minutes: 20,
          }],
          matchingDishes: [],
          suggestions: [],
          blockedDishes: [],
          dishSearchStatus: "not_requested" as const,
          hasNearMatches: false,
          message: null,
        };
      }),
      getMenu: vi.fn(async (userId) => {
        expect(userId).toBe("user-a");
        return {
          restaurant: {
            id: "R001",
            name: "Dosa House",
            city: "Bengaluru",
            cuisine: "South Indian",
            rating: 4.7,
            open_hours: "10:00-23:00",
            is_open: true,
            price_band: 2,
          },
          dishes: [{
            id: "D0001",
            name: "Mysore Masala Dosa",
            veg_type: "veg",
            jain_friendly: true,
            spice_level: 2,
            allergens: [],
            price: 120,
            prep_minutes: 10,
            rating: 4.6,
          }],
        };
      }),
      setCartQuantity: vi.fn(async (userId) => {
        expect(userId).toBe("user-a");
        return cart;
      }),
      viewCart: vi.fn(async (userId) => {
        expect(userId).toBe("user-a");
        return cart;
      }),
    },
    orders: {
      previewOrder: vi.fn(async (userId) => {
        expect(userId).toBe("user-a");
        return {
          confirmationId,
          cartRevision: 1,
          total: 120,
          etaMinutes: 20,
          expiresAt: new Date("2026-12-21T10:10:00Z"),
          requiresHighValueConfirmation: false,
          profileBudget: null,
          exceedsProfileBudget: false,
          items: cart.items,
        };
      }),
      placeOrder: vi.fn(async (userId, id) => {
        expect(userId).toBe("user-a");
        if (id !== confirmationId) {
          throw new OrderConfirmationNotFoundError();
        }
        return order;
      }),
      trackOrder: vi.fn(async (userId) => {
        expect(userId).toBe("user-a");
        return order;
      }),
      listOrders: vi.fn(async (userId) => {
        expect(userId).toBe("user-a");
        return [order];
      }),
      cancelOrder: vi.fn(async (userId) => {
        expect(userId).toBe("user-a");
        return { ...order, status: "CANCELLED" as const };
      }),
    },
  };
}

async function startServer(services: McpServices): Promise<{
  server: Server;
  url: URL;
}> {
  const server = createApp(makeAuth(), services).listen(0);
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Test HTTP server did not bind to a TCP port.");
  }
  return {
    server,
    url: new URL(`http://127.0.0.1:${address.port}/mcp`),
  };
}

function makeClient(url: URL, token?: string): {
  client: Client;
  transport: StreamableHTTPClientTransport;
} {
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
  });
  const client = new Client(
    { name: "twiggy-mcp-test", version: "1.0.0" },
    { versionNegotiation: { mode: "auto" } },
  );
  return { client, transport };
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}

describe("MCP Streamable HTTP endpoint", () => {
  const clients: Client[] = [];
  const transports: StreamableHTTPClientTransport[] = [];
  const servers: Server[] = [];

  afterEach(async () => {
    await Promise.all(clients.map((client) => client.close()));
    await Promise.all(transports.map((transport) => transport.close()));
    await Promise.all(servers.map(closeServer));
    clients.length = 0;
    transports.length = 0;
    servers.length = 0;
  });

  it("lists the eight tools with no user identity or diet inputs", async () => {
    const { server, url } = await startServer(makeServices());
    servers.push(server);
    const { client, transport } = makeClient(url, userToken);
    clients.push(client);
    transports.push(transport);
    await client.connect(transport);

    const listed = await client.listTools();
    expect(listed.tools.map((tool) => tool.name).sort()).toEqual([
      "add_to_cart",
      "cancel_order",
      "get_menu",
      "place_order",
      "preview_order",
      "search_restaurants",
      "track_order",
      "view_cart",
    ]);
    for (const tool of listed.tools) {
      expect(JSON.stringify(tool.inputSchema)).not.toMatch(/userId|diet|allergens/);
      expect(tool.outputSchema).toBeDefined();
    }
    expect(JSON.stringify(listed.tools.map((tool) => [
      tool.inputSchema,
      tool.outputSchema,
    ]))).not.toMatch(/"type"\s*:\s*\[/);
    const cartTool = listed.tools.find((tool) => tool.name === "view_cart");
    expect(JSON.stringify(cartTool?.outputSchema))
      .toContain('"anyOf":[{"type":"string"},{"type":"null"}]');
    const addTool = listed.tools.find((tool) => tool.name === "add_to_cart");
    expect(JSON.stringify(addTool?.inputSchema))
      .toContain('"required":["dishId","quantity"]');
  });

  it("rejects MCP initialization without a bearer token", async () => {
    const { server, url } = await startServer(makeServices());
    servers.push(server);
    const { client, transport } = makeClient(url);
    clients.push(client);
    transports.push(transport);

    await expect(client.connect(transport)).rejects.toThrow();
  });

  it("supports search, menu, cart, preview, placement, tracking, and cancellation", async () => {
    const services = makeServices();
    const { server, url } = await startServer(services);
    servers.push(server);
    const { client, transport } = makeClient(url, userToken);
    clients.push(client);
    transports.push(transport);
    await client.connect(transport);

    const search = await client.callTool({
      name: "search_restaurants",
      arguments: { cuisine: "South Indian", maxEtaMinutes: 30 },
    });
    expect(search.structuredContent).toMatchObject({
      restaurants: [{ id: "R001", eta_minutes: 20 }],
    });
    const emptyCuisineSearch = await client.callTool({
      name: "search_restaurants",
      arguments: {
        cuisine: "", dishName: "", veg: null, minPrice: null, maxPrice: null,
        minRating: null, maxSpiceLevel: null, minSpiceLevel: null, maxEtaMinutes: null,
      },
    });
    expect(emptyCuisineSearch.isError).not.toBe(true);
    expect(emptyCuisineSearch.structuredContent).toMatchObject({
      restaurants: [{ id: "R001" }],
    });
    const dishSearch = await client.callTool({
      name: "search_restaurants",
      arguments: { dishName: "Mysore Masala Dosa" },
    });
    expect(dishSearch.structuredContent).toMatchObject({
      restaurants: [{ id: "R001" }],
    });

    const menu = await client.callTool({
      name: "get_menu",
      arguments: { restaurantId: "R001" },
    });
    expect(menu.structuredContent).toMatchObject({
      restaurant: { id: "R001" },
      dishes: [{ id: "D0001" }],
    });
    expect(JSON.stringify(menu.structuredContent)).not.toContain("description");

    const added = await client.callTool({
      name: "add_to_cart",
      arguments: { dishId: "D0001", quantity: 1 },
    });
    expect(added.structuredContent).toMatchObject({ cart: { total: 120 } });

    const viewed = await client.callTool({ name: "view_cart", arguments: {} });
    expect(viewed.structuredContent).toMatchObject({ cart: { items: [{ dishId: "D0001" }] } });

    const preview = await client.callTool({ name: "preview_order", arguments: {} });
    expect(preview.structuredContent).toMatchObject({
      confirmationId,
      requiresHighValueConfirmation: false,
      profileBudget: null,
      exceedsProfileBudget: false,
    });

    const placed = await client.callTool({
      name: "place_order",
      arguments: { confirmationId },
    });
    expect(placed.structuredContent).toMatchObject({ id: orderId, status: "PLACED" });

    const tracked = await client.callTool({
      name: "track_order",
      arguments: { orderId },
    });
    expect(tracked.structuredContent).toMatchObject({ id: orderId });

    const cancelled = await client.callTool({
      name: "cancel_order",
      arguments: { orderId },
    });
    expect(cancelled.structuredContent).toMatchObject({ id: orderId, status: "CANCELLED" });

    expect(services.commerce.searchRestaurants).toHaveBeenCalledWith(
      "user-a",
      { cuisine: "South Indian", maxEtaMinutes: 30 },
    );
    expect(services.commerce.searchRestaurants).toHaveBeenCalledWith(
      "user-a",
      { dishName: "Mysore Masala Dosa" },
    );
    expect(services.commerce.setCartQuantity).toHaveBeenCalledWith(
      "user-a",
      undefined,
      "D0001",
      1,
    );
    expect(services.orders.placeOrder).toHaveBeenCalledWith("user-a", confirmationId, undefined);
  });

  it("returns an MCP error when place_order receives a fake confirmation id", async () => {
    const services = makeServices();
    const { server, url } = await startServer(services);
    servers.push(server);
    const { client, transport } = makeClient(url, userToken);
    clients.push(client);
    transports.push(transport);
    await client.connect(transport);

    const result = await client.callTool({
      name: "place_order",
      arguments: { confirmationId: "fake-confirmation-id" },
    });
    expect(result.isError).toBe(true);
    expect(services.orders.placeOrder).toHaveBeenCalledWith(
      "user-a",
      "fake-confirmation-id",
      undefined,
    );
  });

  it("passes a caller-stated budget to cart and preview services", async () => {
    const services = makeServices();
    const { server, url } = await startServer(services);
    servers.push(server);
    const { client, transport } = makeClient(url, userToken);
    clients.push(client);
    transports.push(transport);
    await client.connect(transport);

    await client.callTool({
      name: "add_to_cart",
      arguments: { dishId: "D0001", quantity: 1, budgetLimit: 100 },
    });
    await client.callTool({
      name: "preview_order",
      arguments: { budgetLimit: 100 },
    });

    expect(services.commerce.setCartQuantity).toHaveBeenCalledWith(
      "user-a",
      undefined,
      "D0001",
      1,
      100,
    );
    expect(services.orders.previewOrder).toHaveBeenCalledWith("user-a", 100);
  });

  it("rejects tool arguments that try to supply a user id", async () => {
    const services = makeServices();
    const { server, url } = await startServer(services);
    servers.push(server);
    const { client, transport } = makeClient(url, userToken);
    clients.push(client);
    transports.push(transport);
    await client.connect(transport);

    const result = await client.callTool({
      name: "view_cart",
      arguments: { userId: "user-b" },
    });

    expect(result.isError).toBe(true);
    expect(services.commerce.viewCart).not.toHaveBeenCalled();
  });
});
