import { Router, type ErrorRequestHandler, type Response } from "express";
import {
  AuthError,
  UnauthorizedTokenError,
  type AuthService,
} from "../services/auth.js";
import type { createOrderServices } from "../services/orders.js";

type OrderServices = ReturnType<typeof createOrderServices>;

function authenticatedUserId(response: Response): string {
  const userId: unknown = response.locals.authUserId;
  if (typeof userId !== "string") {
    throw new UnauthorizedTokenError();
  }
  return userId;
}

export function createOrdersRouter(auth: AuthService, orders: OrderServices): Router {
  const router = Router();

  router.use("/api/orders", async (request, response, next) => {
    try {
      response.locals.authUserId = await auth.getUserIdFromBearerToken(
        request.get("authorization"),
      );
      next();
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/orders", async (_request, response, next) => {
    try {
      response.status(200).json({
        orders: await orders.listOrders(authenticatedUserId(response)),
      });
    } catch (error) {
      next(error);
    }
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
