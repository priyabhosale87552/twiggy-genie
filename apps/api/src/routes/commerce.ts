import { Router, type ErrorRequestHandler, type Response } from "express";
import { z } from "zod";
import {
  AuthError,
  UnauthorizedTokenError,
  type AuthService,
} from "../services/auth.js";
import {
  CartRestaurantMismatchError,
  DishRestaurantMismatchError,
  MAX_BUDGET_LIMIT,
  OrderBudgetExceededError,
  RestaurantUnavailableError,
  UnsafeDishError,
  UserProfileNotFoundError,
  type createCommerceServices,
} from "../services/commerce.js";
import {
  CartChangedSincePreviewError,
  EmptyCartError,
  HighValueConfirmationRequiredError,
  OrderConfirmationExpiredError,
  OrderConfirmationNotFoundError,
  OrderConfirmationOwnershipError,
  OrderConfirmationUsedError,
  OrderNotCancellableError,
  OrderNotFoundError,
  OrderPriceChangedError,
  type createOrderServices,
} from "../services/orders.js";

type CommerceServices = ReturnType<typeof createCommerceServices>;
type OrderServices = ReturnType<typeof createOrderServices>;

const queryNumber = z.string()
  .regex(/^(?:\d+(?:\.\d*)?|\.\d+)$/)
  .transform(Number)
  .pipe(z.number().finite().nonnegative());
const optionalQueryNumber = z.preprocess(
  (value) => value === null || value === "" ? undefined : value,
  queryNumber.optional(),
);
const optionalQueryText = z.preprocess(
  (value) => value === null || value === "" ? undefined : value,
  z.string().trim().min(1).max(100).optional(),
);
const optionalJsonNumber = z.preprocess(
  (value) => value === null || value === "" ? undefined : value,
  z.number().int().min(0).max(MAX_BUDGET_LIMIT).optional(),
);
const optionalJsonBoolean = z.preprocess(
  (value) => value === null || value === "" ? undefined : value,
  z.boolean().optional(),
);
const restaurantSearchQuery = z.object({
  cuisine: optionalQueryText,
  veg: z.preprocess((value) => value === null || value === "" ? undefined : value,
    z.enum(["true", "false"]).transform((value) => value === "true").optional()),
  minPrice: optionalQueryNumber,
  maxPrice: optionalQueryNumber,
  minRating: z.preprocess((value) => value === null || value === "" ? undefined : value,
    queryNumber.pipe(z.number().min(0).max(5)).optional()),
  maxEta: optionalQueryNumber,
  spice: z.preprocess((value) => value === null || value === "" ? undefined : value,
    queryNumber.pipe(z.number().int().min(0).max(5)).optional()),
  minSpice: z.preprocess((value) => value === null || value === "" ? undefined : value,
    queryNumber.pipe(z.number().int().min(0).max(5)).optional()),
  dish: optionalQueryText,
}).strict();
const cartItemInput = z.object({
  dishId: z.string().trim().min(1).max(100),
  quantity: z.number().int().min(0),
}).strict();
const previewInput = z.object({
  budgetLimit: optionalJsonNumber,
}).strict();
const placeOrderInput = z.object({
  confirmationId: z.string().trim().min(1).max(100),
  highValueConfirmed: optionalJsonBoolean,
}).strict();
const idInput = z.string().trim().min(1).max(100);

function authenticatedUserId(response: Response): string {
  const userId: unknown = response.locals.authUserId;
  if (typeof userId !== "string") throw new UnauthorizedTokenError();
  return userId;
}

function statusForServiceError(error: unknown): number {
  if (error instanceof AuthError) return error.statusCode;
  if (error instanceof UserProfileNotFoundError ||
      error instanceof RestaurantUnavailableError ||
      error instanceof OrderConfirmationNotFoundError ||
      error instanceof OrderConfirmationOwnershipError ||
      error instanceof OrderNotFoundError) return 404;
  if (error instanceof UnsafeDishError) return 422;
  if (error instanceof RangeError || error instanceof DishRestaurantMismatchError) return 400;
  if (
    error instanceof CartRestaurantMismatchError ||
    error instanceof OrderBudgetExceededError ||
    error instanceof EmptyCartError ||
    error instanceof OrderConfirmationExpiredError ||
    error instanceof OrderConfirmationUsedError ||
    error instanceof CartChangedSincePreviewError ||
    error instanceof OrderPriceChangedError ||
    error instanceof HighValueConfirmationRequiredError ||
    error instanceof OrderNotCancellableError
  ) return 409;
  return 500;
}

function sendServiceError(error: unknown, response: Response): void {
  const status = statusForServiceError(error);
  if (status === 500) {
    const name = error instanceof Error ? error.name : "UnknownError";
    const message = error instanceof Error ? error.message : String(error);
    const stack = error instanceof Error ? error.stack ?? "" : "";
    const databaseUrl = process.env.DATABASE_URL ?? "";
    const redact = (value: string) => {
      const safe = databaseUrl ? value.split(databaseUrl).join("[REDACTED]") : value;
      return safe
        .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
        .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, "$1[REDACTED]@");
    };
    console.error(`[api commerce] ${redact(name)}: ${redact(message)}\n${redact(stack)}`);
  }
  response.status(status).json({
    error: status === 500 ? "The request could not be completed." :
      error instanceof Error ? error.message : "The request could not be completed.",
  });
}

export function createCommerceRouter(
  auth: AuthService,
  commerce: CommerceServices,
  orders: OrderServices,
): Router {
  const router = Router();
  router.use(["/api/restaurants", "/api/cart", "/api/orders"], async (request, response, next) => {
    try {
      response.locals.authUserId = await auth.getUserIdFromBearerToken(request.get("authorization"));
      next();
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/restaurants", async (request, response) => {
    const parsed = restaurantSearchQuery.safeParse(request.query);
    if (!parsed.success) {
      response.status(400).json({ error: "Restaurant search filters are invalid." });
      return;
    }
    const query = parsed.data;
    try {
      response.status(200).json(await commerce.searchRestaurants(authenticatedUserId(response), {
        ...(query.cuisine === undefined ? {} : { cuisine: query.cuisine }),
        ...(query.veg === undefined ? {} : { veg: query.veg }),
        ...(query.minPrice === undefined ? {} : { minPrice: query.minPrice }),
        ...(query.maxPrice === undefined ? {} : { maxPrice: query.maxPrice }),
        ...(query.minRating === undefined ? {} : { minRating: query.minRating }),
        ...(query.maxEta === undefined ? {} : { maxEtaMinutes: query.maxEta }),
        ...(query.spice === undefined ? {} : { maxSpiceLevel: query.spice }),
        ...(query.minSpice === undefined ? {} : { minSpiceLevel: query.minSpice }),
        ...(query.dish === undefined ? {} : { dishName: query.dish }),
      }));
    } catch (error) { sendServiceError(error, response); }
  });

  router.get("/api/restaurants/:id/menu", async (request, response) => {
    const restaurantId = idInput.safeParse(request.params.id);
    if (!restaurantId.success) {
      response.status(400).json({ error: "Restaurant id is invalid." });
      return;
    }
    try {
      response.status(200).json(await commerce.getMenu(authenticatedUserId(response), restaurantId.data));
    } catch (error) { sendServiceError(error, response); }
  });

  router.get("/api/cart", async (_request, response) => {
    try {
      response.status(200).json(await commerce.viewCart(authenticatedUserId(response)));
    } catch (error) { sendServiceError(error, response); }
  });

  router.put("/api/cart/items", async (request, response) => {
    const input = cartItemInput.safeParse(request.body);
    if (!input.success) {
      response.status(400).json({ error: "Cart item must contain a valid dishId and non-negative integer quantity." });
      return;
    }
    try {
      response.status(200).json(await commerce.setCartQuantity(
        authenticatedUserId(response), undefined, input.data.dishId, input.data.quantity,
      ));
    } catch (error) { sendServiceError(error, response); }
  });

  router.post("/api/orders/preview", async (request, response) => {
    const input = previewInput.safeParse(request.body ?? {});
    if (!input.success) {
      response.status(400).json({ error: "Preview budgetLimit is invalid." });
      return;
    }
    try {
      response.status(200).json(await orders.previewOrder(authenticatedUserId(response), input.data.budgetLimit));
    } catch (error) { sendServiceError(error, response); }
  });

  router.post("/api/orders", async (request, response) => {
    const input = placeOrderInput.safeParse(request.body);
    if (!input.success) {
      response.status(400).json({ error: "A valid confirmationId and optional highValueConfirmed flag are required." });
      return;
    }
    try {
      response.status(201).json(await orders.placeOrder(
        authenticatedUserId(response), input.data.confirmationId, input.data.highValueConfirmed,
      ));
    } catch (error) { sendServiceError(error, response); }
  });

  router.get("/api/orders/:id", async (request, response) => {
    const orderId = idInput.safeParse(request.params.id);
    if (!orderId.success) {
      response.status(400).json({ error: "Order id is invalid." });
      return;
    }
    try {
      response.status(200).json(await orders.trackOrder(authenticatedUserId(response), orderId.data));
    } catch (error) { sendServiceError(error, response); }
  });

  router.post("/api/orders/:id/cancel", async (request, response) => {
    const orderId = idInput.safeParse(request.params.id);
    if (!orderId.success) {
      response.status(400).json({ error: "Order id is invalid." });
      return;
    }
    if (Object.keys(request.body ?? {}).length > 0) {
      response.status(400).json({ error: "Order cancellation does not accept a request body." });
      return;
    }
    try {
      response.status(200).json(await orders.cancelOrder(authenticatedUserId(response), orderId.data));
    } catch (error) { sendServiceError(error, response); }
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
