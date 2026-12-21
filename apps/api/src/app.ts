import express from "express";
import type { ErrorRequestHandler } from "express";
import { AuthError, type AuthService } from "./services/auth.js";
import { createAuthRouter } from "./routes/auth.js";

export function createApp(auth?: AuthService) {
  const app = express();

  app.use(express.json({ limit: "32kb" }));
  app.get("/health", (_request, response) => {
    response.status(200).json({ status: "ok" });
  });
  if (auth) {
    app.use(createAuthRouter(auth));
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
