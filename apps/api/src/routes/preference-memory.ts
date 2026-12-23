import { Router, type ErrorRequestHandler } from "express";
import { AuthError, UnauthorizedTokenError, type AuthService } from "../services/auth.js";
import type { createPreferenceMemoryService } from "../services/preference-memory.js";

type PreferenceMemoryService = ReturnType<typeof createPreferenceMemoryService>;

export function createPreferenceMemoryRouter(auth: AuthService, memory: PreferenceMemoryService): Router {
  const router = Router();
  router.use("/api/orders/memory", async (request, response, next) => {
    try {
      response.locals.authUserId = await auth.getUserIdFromBearerToken(request.get("authorization"));
      next();
    } catch (error) { next(error); }
  });

  router.get("/api/orders/memory", async (_request, response, next) => {
    const userId: unknown = response.locals.authUserId;
    if (typeof userId !== "string") return next(new UnauthorizedTokenError());
    try {
      response.status(200).json(await memory.getMemory(userId));
    } catch (error) { next(error); }
  });

  router.delete("/api/orders/memory", async (_request, response, next) => {
    const userId: unknown = response.locals.authUserId;
    if (typeof userId !== "string") return next(new UnauthorizedTokenError());
    try {
      await memory.clearMemory(userId);
      response.status(200).json({ cleared: true });
    } catch (error) { next(error); }
  });

  const errors: ErrorRequestHandler = (error, _request, response, next) => {
    if (error instanceof AuthError) {
      response.status(error.statusCode).json({ error: error.message });
      return;
    }
    next(error);
  };
  router.use(errors);
  return router;
}
