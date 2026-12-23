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
    app.use(createAuthRouter(auth));
  }
  if (restServices?.chats || restServices?.orders) {
    if (!auth) {
      throw new Error("User-scoped REST services require an authentication service.");
    }
    if (restServices.chats) {
      app.use(createChatRouter(auth, restServices.chats));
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
  if (restServices?.preferenceMemory) {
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
