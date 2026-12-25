import { Router, type Request, type Response } from "express";
import {
  AuthError,
  UnauthorizedTokenError,
  type AuthService,
} from "../services/auth.js";

export interface EvalTokenRateLimitOptions {
  limit?: number;
  windowMs?: number;
  now?: () => number;
}

export function createEvalTokenRateLimiter(options: EvalTokenRateLimitOptions = {}) {
  const limit = options.limit ?? 600;
  const windowMs = options.windowMs ?? 15 * 60_000;
  const now = options.now ?? Date.now;
  if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1) {
    throw new RangeError("Eval token rate limit and window must be positive integers.");
  }
  const windows = new Map<string, { startedAt: number; count: number }>();
  return (request: Request, response: Response, next: (error?: unknown) => void): void => {
    const currentTime = now();
    const ip = request.ip || request.socket.remoteAddress || "unknown";
    let bucket = windows.get(ip);
    if (!bucket || currentTime - bucket.startedAt >= windowMs || currentTime < bucket.startedAt) {
      bucket = { startedAt: currentTime, count: 0 };
      windows.set(ip, bucket);
    }
    if (bucket.count >= limit) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.startedAt + windowMs - currentTime) / 1000));
      response.setHeader("Retry-After", String(retryAfterSeconds));
      response.status(429).json({ error: "Too many evaluation tokens requested. Try again later." });
      return;
    }
    bucket.count += 1;
    if (windows.size > 10_000) {
      for (const [key, value] of windows) {
        if (currentTime - value.startedAt >= windowMs) windows.delete(key);
      }
    }
    next();
  };
}

function authenticatedUserId(response: Response): string {
  const userId: unknown = response.locals.authUserId;
  if (typeof userId !== "string") {
    throw new UnauthorizedTokenError();
  }
  return userId;
}

export function createAuthRouter(auth: AuthService, evalRateLimit: EvalTokenRateLimitOptions = {}): Router {
  const router = Router();
  const limitEvalTokens = createEvalTokenRateLimiter(evalRateLimit);

  router.post("/api/auth/signup", async (request, response) => {
    response.status(201).json(await auth.signup(request.body));
  });

  router.post("/api/auth/login", async (request, response) => {
    response.status(200).json(await auth.login(request.body));
  });

  router.post("/api/eval/token", limitEvalTokens, async (request, response) => {
    response.status(200).json(await auth.createEvalToken(request.body));
  });

  router.post("/api/auth/logout", async (request, response) => {
    await auth.logout(request.get("authorization"));
    response.status(204).end();
  });

  router.use("/api/profile", async (request, response, next) => {
    try {
      const userId = await auth.getUserIdFromBearerToken(request.get("authorization"));
      response.locals.authUserId = userId;
      next();
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/profile", async (_request: Request, response: Response) => {
    response.status(200).json(await auth.getProfile(authenticatedUserId(response)));
  });

  router.put("/api/profile", async (request, response) => {
    response.status(200).json(
      await auth.updateProfile(authenticatedUserId(response), request.body),
    );
  });

  router.use((error: unknown, _request: Request, response: Response, next: (error?: unknown) => void) => {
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
    next(error);
  });

  return router;
}
