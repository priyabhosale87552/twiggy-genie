import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../app.js";
import { OrderNotFoundError } from "../services/orders.js";
import { createOrderEventsRouter } from "./order-events.js";

const orderId = "11111111-1111-4111-8111-111111111111";

const auth = {
  getUserIdFromBearerToken: vi.fn(async (header?: string) => {
    if (header === "Bearer user-a") return "user-a";
    if (header === "Bearer user-b") return "user-b";
    throw new Error("Unauthorized");
  }),
} as never;

function makeApp(trackOrder: (userId: string, orderId: string) => Promise<unknown>) {
  const app = createApp();
  app.use(createOrderEventsRouter(auth, { trackOrder } as never, { pollIntervalMs: 1 }));
  return app;
}

afterEach(() => vi.restoreAllMocks());

describe("order status event stream", () => {
  it("refuses another user's order", async () => {
    const trackOrder = vi.fn(async (userId: string) => {
      if (userId !== "user-a") throw new OrderNotFoundError();
      return { id: "O1", status: "PLACED", etaMinutes: 30 };
    });
    const response = await request(makeApp(trackOrder)).get(`/api/orders/${orderId}/events`).set("authorization", "Bearer user-b");
    expect(response.status).toBe(404);
    expect(trackOrder).toHaveBeenCalledWith("user-b", orderId);
  });

  it("streams status changes in order and ends at DELIVERED", async () => {
    const states = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
    let index = 0;
    const trackOrder = vi.fn(async () => ({
      id: orderId, status: states[Math.min(index++, states.length - 1)], etaMinutes: Math.max(0, 4 - index),
    }));
    const response = await request(makeApp(trackOrder)).get(`/api/orders/${orderId}/events`).set("authorization", "Bearer user-a");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/event-stream");
    const statuses = [...response.text.matchAll(/"status":"([A-Z_]+)"/g)].map((match) => match[1]);
    expect(statuses).toEqual(states);
    expect(trackOrder).toHaveBeenCalledTimes(5);
  });

  it("sends the current state first on reconnect and immediately closes a delivered order", async () => {
    const trackOrder = vi.fn(async () => ({ id: orderId, status: "DELIVERED", etaMinutes: 0 }));
    const response = await request(makeApp(trackOrder)).get(`/api/orders/${orderId}/events`).set("authorization", "Bearer user-a");
    expect(response.text).toContain('"status":"DELIVERED","etaMinutes":0');
    expect(trackOrder).toHaveBeenCalledTimes(1);
  });
});
