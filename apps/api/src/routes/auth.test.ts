import { describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { createAuthRouter } from "./auth.js";

describe("evaluation token rate limit", () => {
  it("allows fifteen requests from an IP and then returns a retryable 429", async () => {
    const auth = { createEvalToken: vi.fn(async () => ({ token: "test-token" })) };
    const app = express();
    app.use(express.json());
    app.use(createAuthRouter(auth as never, { limit: 15, windowMs: 60_000 }));
    const body = { diet: "veg", allergens: [], city: "Pune", budget: 500 };

    for (let index = 0; index < 15; index += 1) {
      await request(app).post("/api/eval/token").send(body).expect(200);
    }
    const limited = await request(app).post("/api/eval/token").send(body).expect(429);
    expect(limited.headers["retry-after"]).toBe("60");
    expect(auth.createEvalToken).toHaveBeenCalledTimes(15);
  });

  it("resets its window when time advances", async () => {
    let now = 10_000;
    const auth = { createEvalToken: vi.fn(async () => ({ token: "test-token" })) };
    const app = express();
    app.use(express.json());
    app.use(createAuthRouter(auth as never, { limit: 1, windowMs: 1000, now: () => now }));
    const body = { diet: "veg", allergens: [], city: "Pune", budget: 500 };

    await request(app).post("/api/eval/token").send(body).expect(200);
    await request(app).post("/api/eval/token").send(body).expect(429);
    now += 1000;
    await request(app).post("/api/eval/token").send(body).expect(200);
  });
});
