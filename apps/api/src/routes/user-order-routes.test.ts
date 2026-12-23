import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../app.js";

describe("mounted order, memory, and tracking routes", () => {
  it("loads orders, memory, and tracking without route collisions", async () => {
    const orderId = "11111111-1111-4111-8111-111111111111";
    const auth = {
      getUserIdFromBearerToken: vi.fn(async (authorization?: string) => {
        if (authorization !== "Bearer test-user") throw new Error("Unauthorized");
        return "user-a";
      }),
    };
    const order = {
      id: orderId, confirmationId: "C001", status: "DELIVERED", etaMinutes: 0,
      total: 390, createdAt: "2026-12-23T10:00:00.000Z", items: [],
    };
    const orders = {
      listOrders: vi.fn(async () => [order]),
      trackOrder: vi.fn(async () => order),
    };
    const memory = {
      getMemory: vi.fn(async () => ({
        hasHistory: false, mostOrderedDishes: [], mostOrderedRestaurants: [],
        usualDiet: null, usualSpiceLevel: null, lastOrder: null, suggestion: null,
      })),
    };
    const app = createApp(auth as never, undefined, {
      commerce: {} as never,
      orders: orders as never,
      preferenceMemory: memory as never,
    });

    const list = await request(app).get("/api/orders").set("authorization", "Bearer test-user").expect(200);
    expect(list.body.orders[0]).toMatchObject({ id: orderId, etaMinutes: 0 });
    const preference = await request(app).get("/api/orders/memory").set("authorization", "Bearer test-user").expect(200);
    expect(preference.body).toMatchObject({ hasHistory: false, suggestion: null });
    const tracking = await request(app).get(`/api/orders/${orderId}/events`).set("authorization", "Bearer test-user").expect(200);
    expect(tracking.headers["content-type"]).toContain("text/event-stream");
    expect(tracking.text).toContain(`"orderId":"${orderId}","status":"DELIVERED","etaMinutes":0`);
    expect(orders.trackOrder).toHaveBeenCalledWith("user-a", orderId);
    expect(memory.getMemory).toHaveBeenCalledWith("user-a");
  });
});
