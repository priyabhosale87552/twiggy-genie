import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../app.js";
import { UnauthorizedTokenError, type AuthService } from "../services/auth.js";
import type { createCommerceServices } from "../services/commerce.js";
import { OrderConfirmationNotFoundError } from "../services/orders.js";
import type { createOrderServices } from "../services/orders.js";

function makeFixture() {
  const commerce = {
    searchRestaurants: vi.fn(async (_userId: string, _filters: unknown) => ({
      restaurants: [], matchingDishes: [], suggestions: [], dishSearchStatus: "not_requested",
      hasNearMatches: false, message: null,
    })),
    getMenu: vi.fn(async (_userId: string, restaurantId: string) => ({
      restaurant: { id: restaurantId, name: "Menu Place", city: "Pune", cuisine: "Indian", rating: 4.5, open_hours: "10:00-23:00", is_open: true, price_band: 2 },
      dishes: [],
    })),
    viewCart: vi.fn(async (userId: string) => ({ restaurantId: null, items: [], total: userId === "user-a" ? 0 : 10 })),
    setCartQuantity: vi.fn(async (userId: string, restaurantId: string | undefined, dishId: string, quantity: number) => ({
      restaurantId: restaurantId ?? "R001", items: quantity === 0 ? [] : [{ dishId, name: userId, quantity, unitPrice: 100, subtotal: 100 * quantity }], total: 100 * quantity,
    })),
  } as unknown as ReturnType<typeof createCommerceServices>;
  const orders = {
    previewOrder: vi.fn(async (userId: string) => ({ confirmationId: `preview-${userId}` })),
    placeOrder: vi.fn(async (_userId: string, _confirmationId: string, _confirmed?: boolean) => {
      throw new OrderConfirmationNotFoundError();
    }),
    trackOrder: vi.fn(async (userId: string, orderId: string) => ({ id: orderId, owner: userId })),
    listOrders: vi.fn(async () => []),
    cancelOrder: vi.fn(async (userId: string, orderId: string) => ({ id: orderId, owner: userId, status: "CANCELLED" })),
  } as unknown as ReturnType<typeof createOrderServices>;
  const tokens: Record<string, string> = { "Bearer token-a": "user-a", "Bearer token-b": "user-b" };
  const auth = {
    getUserIdFromBearerToken: vi.fn(async (authorization?: string) => {
      const userId = authorization ? tokens[authorization] : undefined;
      if (!userId) throw new UnauthorizedTokenError();
      return userId;
    }),
  } as unknown as AuthService;
  const app = createApp(auth, undefined, { commerce, orders });
  return { app, commerce, orders, auth };
}

describe("authenticated REST commerce routes", () => {
  it("requires a bearer token and rejects invalid authentication", async () => {
    const { app } = makeFixture();
    const response = await request(app).get("/api/restaurants");
    expect(response.status).toBe(401);
    expect(response.body.error).toMatch(/token is invalid or expired/i);
  });

  it("validates and maps every restaurant search filter to shared services", async () => {
    const { app, commerce } = makeFixture();
    const response = await request(app)
      .get("/api/restaurants?cuisine=Indian&veg=true&minPrice=100&maxPrice=400&minRating=4&maxEta=30&spice=2&dish=Paneer%20Tikka")
      .set("Authorization", "Bearer token-a");

    expect(response.status).toBe(200);
    expect(commerce.searchRestaurants).toHaveBeenCalledWith("user-a", {
      cuisine: "Indian", veg: true, minPrice: 100, maxPrice: 400, minRating: 4,
      maxEtaMinutes: 30, maxSpiceLevel: 2, dishName: "Paneer Tikka",
    });
    const emptyCuisine = await request(app)
      .get("/api/restaurants?cuisine=&maxPrice=&minRating=&maxEta=&spice=&dish=")
      .set("Authorization", "Bearer token-a");
    expect(emptyCuisine.status).toBe(200);
    expect(commerce.searchRestaurants).toHaveBeenLastCalledWith("user-a", {});
    const invalid = await request(app)
      .get("/api/restaurants?spice=6")
      .set("Authorization", "Bearer token-a");
    expect(invalid.status).toBe(400);
    expect(invalid.body).toHaveProperty("error");
  });

  it("keeps menus, carts, and orders scoped to the bearer user and omits descriptions", async () => {
    const { app, commerce, orders } = makeFixture();
    const menu = await request(app).get("/api/restaurants/R001/menu").set("Authorization", "Bearer token-a");
    expect(menu.status).toBe(200);
    expect(menu.body.restaurant).not.toHaveProperty("description");

    const cartA = await request(app).get("/api/cart").set("Authorization", "Bearer token-a");
    const cartB = await request(app).get("/api/cart").set("Authorization", "Bearer token-b");
    expect(cartA.body.total).toBe(0);
    expect(cartB.body.total).toBe(10);
    await request(app).put("/api/cart/items").set("Authorization", "Bearer token-b")
      .send({ dishId: "D1", quantity: 2 });
    expect(commerce.setCartQuantity).toHaveBeenCalledWith("user-b", undefined, "D1", 2);

    const order = await request(app).get("/api/orders/O1").set("Authorization", "Bearer token-b");
    expect(order.body).toEqual({ id: "O1", owner: "user-b" });
    expect(orders.trackOrder).toHaveBeenCalledWith("user-b", "O1");
  });

  it("refuses REST placement without a confirmation accepted by the shared order service", async () => {
    const { app, orders } = makeFixture();
    const noId = await request(app).post("/api/orders").set("Authorization", "Bearer token-a").send({});
    expect(noId.status).toBe(400);
    expect(noId.body).toHaveProperty("error");

    const invalidId = await request(app).post("/api/orders")
      .set("Authorization", "Bearer token-a")
      .send({ confirmationId: "not-previewed" });
    expect(invalidId.status).toBe(404);
    expect(invalidId.body.error).toMatch(/confirmation/i);
    expect(orders.placeOrder).toHaveBeenCalledWith("user-a", "not-previewed", undefined);
  });
});
