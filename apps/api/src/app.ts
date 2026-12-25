import express from "express";
import type { ErrorRequestHandler } from "express";
import { AuthError, type AuthService } from "./services/auth.js";
import { createMcpRouter, type McpServices } from "./mcp.js";
import { createAuthRouter } from "./routes/auth.js";
import { createChatRouter } from "./routes/chats.js";
import { createOrdersRouter } from "./routes/orders.js";
import { createCommerceRouter } from "./routes/commerce.js";
import { createPreferenceMemoryRouter } from "./routes/preference-memory.js";
import { createOrderEventsRouter } from "./routes/order-events.js";
import type { createCommerceServices } from "./services/commerce.js";
import type { createPreferenceMemoryService } from "./services/preference-memory.js";
import type { createChatServices } from "./services/chats.js";
import type { createOrderServices } from "./services/orders.js";

export interface RestServices {
  commerce?: ReturnType<typeof createCommerceServices>;
  preferenceMemory?: ReturnType<typeof createPreferenceMemoryService>;
  orderEventPollIntervalMs?: number;
  chats?: ReturnType<typeof createChatServices>;
  orders?: ReturnType<typeof createOrderServices>;
}

export function createApp(
  auth?: AuthService,
  mcpServices?: McpServices,
  restServices?: RestServices,
) {
  const app = express();

  app.use(express.json({ limit: "32kb" }));
  app.get("/health", (_request, response) => {
    response.status(200).json({ status: "ok" });
  });
  if (auth) {
    const rateLimit = (value: string | undefined, fallback: number): number => {
      if (value === undefined || value.trim() === "") return fallback;
      const parsed = Number(value);
      if (!Number.isSafeInteger(parsed) || parsed < 1) throw new RangeError("Eval token rate-limit settings must be positive integers.");
      return parsed;
    };
    app.use(createAuthRouter(auth, {
      limit: rateLimit(process.env.EVAL_TOKEN_RATE_LIMIT, 600),
      windowMs: rateLimit(process.env.EVAL_TOKEN_RATE_WINDOW_MS, 15 * 60_000),
    }));
  }
  if (restServices?.chats || restServices?.orders) {
    if (!auth) {
      throw new Error("User-scoped REST services require an authentication service.");
    }
    if (restServices.chats) {
      app.use(createChatRouter(auth, restServices.chats));
    }
    if (restServices.preferenceMemory) {
      app.use(createPreferenceMemoryRouter(auth, restServices.preferenceMemory));
    }
    if (restServices.orders) {
      app.use(createOrdersRouter(auth, restServices.orders));
      app.use(createOrderEventsRouter(auth, restServices.orders, {
        pollIntervalMs: restServices.orderEventPollIntervalMs,
      }));
    }
  }
  if (restServices?.commerce) {
    if (!auth || !restServices.orders) {
      throw new Error("REST commerce routes require authentication and order services.");
    }
    app.use(createCommerceRouter(auth, restServices.commerce, restServices.orders));
  }
  if (restServices?.preferenceMemory && !restServices.orders && !restServices.chats) {
    if (!auth) throw new Error("Preference memory routes require authentication.");
    app.use(createPreferenceMemoryRouter(auth, restServices.preferenceMemory));
  }
  if (mcpServices) {
    if (!auth) {
      throw new Error("MCP services require an authentication service.");
    }
    app.use(createMcpRouter(auth, mcpServices));
  }
  const handleErrors: ErrorRequestHandler = (error, _request, response, _next) => {
    const name = error instanceof Error ? error.name : "UnknownError";
    const message = error instanceof Error ? error.message : String(error);
    const stack = error instanceof Error ? error.stack ?? "" : "";
    const secrets = [process.env.DATABASE_URL ?? ""];
    const redact = (value: string) => {
      let safe = value;
      for (const secret of secrets) if (secret) safe = safe.split(secret).join("[REDACTED]");
      return safe
        .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
        .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, "$1[REDACTED]@");
    };
    console.error(`[api error] ${redact(name)}: ${redact(message)}\n${redact(stack)}`);
    if (error instanceof AuthError) {
      response.status(error.statusCode).json({ error: error.message });
      return;
    }
    if (
      typeof error === "object" &&
      error !== null &&
      "type" in error &&
      error.type === "entity.parse.failed"
    ) {
      response.status(400).json({ error: "Request body must be valid JSON." });
      return;
    }
    response.status(500).json({ error: "Internal server error." });
  };
  app.use(handleErrors);
  return app;
}

export const app = createApp();
