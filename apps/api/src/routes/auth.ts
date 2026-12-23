import { Router, type Request, type Response } from "express";
import {
  AuthError,
  UnauthorizedTokenError,
  type AuthService,
} from "../services/auth.js";

function authenticatedUserId(response: Response): string {
  const userId: unknown = response.locals.authUserId;
  if (typeof userId !== "string") {
    throw new UnauthorizedTokenError();
  }
  return userId;
}

export function createAuthRouter(auth: AuthService): Router {
  const router = Router();

  router.post("/api/auth/signup", async (request, response) => {
    response.status(201).json(await auth.signup(request.body));
  });

  router.post("/api/auth/login", async (request, response) => {
    response.status(200).json(await auth.login(request.body));
  });

  router.post("/api/eval/token", async (request, response) => {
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
