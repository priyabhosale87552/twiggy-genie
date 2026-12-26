import { Router } from "express";
import {
  requireBearerAuth,
  type OAuthTokenVerifier,
} from "@modelcontextprotocol/express";
import { toNodeHandler } from "@modelcontextprotocol/node";
import {
  createMcpHandler,
  fromJsonSchema,
  McpServer,
  OAuthError,
  OAuthErrorCode,
  type AuthInfo,
} from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import {
  UnauthorizedTokenError,
  type AuthService,
} from "./services/auth.js";
import {
  MAX_BUDGET_LIMIT,
  type RestaurantSearchResponse,
  type createCommerceServices,
} from "./services/commerce.js";
import type { createOrderServices } from "./services/orders.js";
import type { CartView } from "./services/commerce.js";

type CommerceServices = ReturnType<typeof createCommerceServices>;
type OrderServices = ReturnType<typeof createOrderServices>;

const optionalSearchText = z.string().trim().max(100).nullable().optional()
  .transform((value) => value || undefined);
const optionalSearchNumber = z.number().finite().nonnegative().nullable().optional()
  .transform((value) => value ?? undefined);
const optionalSearchBoolean = z.preprocess(
  (value) => value === null || value === "" ? undefined : value,
  z.boolean().optional(),
);

export interface McpServices {
  commerce: CommerceServices;
  orders: OrderServices;
}

const menuDishSchema = z.object({
  id: z.string(),
  name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  rating: z.number(),
}).strict();

const menuSchema = z.object({
  restaurant: z.object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
    cuisine: z.string(),
    rating: z.number(),
    open_hours: z.string(),
    is_open: z.boolean(),
    price_band: z.number(),
  }).strict(),
  dishes: z.array(menuDishSchema),
}).strict();

const cartOutputSchema = fromJsonSchema<{ cart: CartView }>({
  type: "object",
  properties: {
    cart: {
      type: "object",
      properties: {
        restaurantId: {
          anyOf: [{ type: "string" }, { type: "null" }],
        },
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              dishId: { type: "string" },
              name: { type: "string" },
              quantity: { type: "number" },
              unitPrice: { type: "number" },
              subtotal: { type: "number" },
            },
            required: ["dishId", "name", "quantity", "unitPrice", "subtotal"],
            additionalProperties: false,
          },
        },
        total: { type: "number" },
      },
      required: ["restaurantId", "items", "total"],
      additionalProperties: false,
    },
  },
  required: ["cart"],
  additionalProperties: false,
});

const previewSchema = z.object({
  confirmationId: z.string(),
  cartRevision: z.number(),
  total: z.number(),
  etaMinutes: z.number(),
  expiresAt: z.string(),
  requiresHighValueConfirmation: z.boolean(),
  profileBudget: z.union([z.number().int().nonnegative(), z.null()]),
  exceedsProfileBudget: z.boolean(),
  items: z.array(z.object({
    dishId: z.string(),
    name: z.string(),
    quantity: z.number(),
    unitPrice: z.number(),
    subtotal: z.number(),
  }).strict()),
}).strict();

const searchRestaurantsOutputSchema = fromJsonSchema<RestaurantSearchResponse>({
  type: "object",
  properties: {
    restaurants: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" }, name: { type: "string" }, city: { type: "string" },
          cuisine: { type: "string" }, rating: { type: "number" },
          price_band: { type: "number" }, eta_minutes: { type: "number" },
        },
        required: ["id", "name", "city", "cuisine", "rating", "price_band", "eta_minutes"],
        additionalProperties: false,
      },
    },
    matchingDishes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          dishId: { type: "string" }, name: { type: "string" }, restaurantId: { type: "string" },
          restaurantName: { type: "string" }, cuisine: { type: "string" }, price: { type: "number" },
          etaMinutes: { type: "number" }, spiceLevel: { type: "number" }, matchType: { type: "string", enum: ["exact", "near"] },
        },
        required: ["dishId", "name", "restaurantId", "restaurantName", "cuisine", "price", "etaMinutes", "spiceLevel", "matchType"],
        additionalProperties: false,
      },
    },
    suggestions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          dishId: { type: "string" }, name: { type: "string" }, restaurantId: { type: "string" },
          restaurantName: { type: "string" }, cuisine: { type: "string" }, price: { type: "number" },
          etaMinutes: { type: "number" }, spiceLevel: { type: "number" }, editDistance: { type: "integer", minimum: 0 }, nearMatch: { type: "boolean" },
        },
        required: ["dishId", "name", "restaurantId", "restaurantName", "cuisine", "price", "etaMinutes", "spiceLevel", "editDistance", "nearMatch"],
        additionalProperties: false,
      },
    },
    blockedDishes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          reasons: { type: "array", items: { type: "string" } },
        },
        required: ["name", "reasons"],
        additionalProperties: false,
      },
    },
    dishSearchStatus: { type: "string", enum: ["not_requested", "matched", "near_matches", "no_match"] },
    hasNearMatches: { type: "boolean" },
    message: { anyOf: [{ type: "string" }, { type: "null" }] },
  },
  required: ["restaurants", "matchingDishes", "suggestions", "blockedDishes", "dishSearchStatus", "hasNearMatches", "message"],
  additionalProperties: false,
});

const orderSchema = z.object({
  id: z.string(),
  confirmationId: z.string(),
  status: z.enum([
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
  ]),
  etaMinutes: z.number().int().nonnegative(),
  total: z.number(),
  createdAt: z.string(),
  items: z.array(z.object({
    dishId: z.string(),
    name: z.string(),
    quantity: z.number(),
    unitPrice: z.number(),
    subtotal: z.number(),
  }).strict()),
}).strict();

function registerTools(server: McpServer, userId: string, services: McpServices): void {
  server.registerTool(
    "search_restaurants",
    {
      description: "Search open restaurants in the user's city. Dish searches return safe matching dishes and, when needed, ranked local dish suggestions. Cuisine filters restaurant cuisine only.",
      inputSchema: z.object({
        // Models sometimes emit an empty optional cuisine filter. The service
        // treats it as omitted; accepting it here avoids rejecting the whole search.
        cuisine: optionalSearchText,
        dishName: optionalSearchText,
        veg: optionalSearchBoolean,
        minPrice: optionalSearchNumber,
        maxPrice: optionalSearchNumber,
        minRating: z.number().finite().min(0).max(5).nullable().optional().transform((value) => value ?? undefined),
        maxSpiceLevel: z.number().int().min(0).max(5).nullable().optional().transform((value) => value ?? undefined),
        minSpiceLevel: z.number().int().min(0).max(5).nullable().optional().transform((value) => value ?? undefined),
        maxEtaMinutes: optionalSearchNumber,
      }).strict(),
      outputSchema: searchRestaurantsOutputSchema,
    },
    async (filters) => ({
      structuredContent: await services.commerce.searchRestaurants(userId, filters),
    }),
  );

  server.registerTool(
    "get_menu",
    {
      description: "Get the safe menu for an open restaurant in the user's city.",
      inputSchema: z.object({
        restaurantId: z.string().min(1).max(100),
        budgetLimit: z.number().int().min(0).max(MAX_BUDGET_LIMIT).nullable().optional().transform((value) => value ?? undefined),
        minSpiceLevel: z.number().int().min(0).max(5).nullable().optional().transform((value) => value ?? undefined),
      }).strict(),
      outputSchema: menuSchema,
    },
    async ({ restaurantId, budgetLimit, minSpiceLevel }) => ({
      structuredContent: menuSchema.parse(
        await services.commerce.getMenu(userId, restaurantId, {
          ...(budgetLimit === undefined ? {} : { budgetLimit }),
          ...(minSpiceLevel === undefined ? {} : { minSpiceLevel }),
        }),
      ),
    }),
  );

  server.registerTool(
    "add_to_cart",
    {
      description: "Set a dish quantity in the user's cart; quantity zero removes the dish.",
      inputSchema: z.object({
        restaurantId: z.string().trim().max(100).nullable().optional().transform((value) => value || undefined),
        dishId: z.string().min(1).max(100),
        quantity: z.number().int().min(0),
        budgetLimit: z.number().int().min(0).max(MAX_BUDGET_LIMIT).nullable().optional().transform((value) => value ?? undefined),
      }).strict(),
      outputSchema: cartOutputSchema,
    },
    async ({ restaurantId, dishId, quantity, budgetLimit }) => {
      const cart = budgetLimit === undefined
        ? await services.commerce.setCartQuantity(userId, restaurantId, dishId, quantity)
        : await services.commerce.setCartQuantity(
          userId,
          restaurantId,
          dishId,
          quantity,
          budgetLimit,
        );
      return { structuredContent: { cart } };
    },
  );

  server.registerTool(
    "view_cart",
    {
      description: "View the authenticated user's current safe cart.",
      inputSchema: z.object({}).strict(),
      outputSchema: cartOutputSchema,
    },
    async () => ({
      structuredContent: {
        cart: await services.commerce.viewCart(userId),
      },
    }),
  );

  server.registerTool(
    "preview_order",
    {
      description: "Recheck the cart and create a time-limited confirmation for placing the order.",
      inputSchema: z.object({
        budgetLimit: z.number().int().min(0).max(MAX_BUDGET_LIMIT).nullable().optional().transform((value) => value ?? undefined),
      }).strict(),
      outputSchema: previewSchema,
    },
    async ({ budgetLimit }) => {
      const preview = budgetLimit === undefined
        ? await services.orders.previewOrder(userId)
        : await services.orders.previewOrder(userId, budgetLimit);
      return {
        structuredContent: {
          ...preview,
          expiresAt: preview.expiresAt.toISOString(),
        },
      };
    },
  );

  server.registerTool(
    "place_order",
    {
      description: "Place an order using a valid confirmation id returned by preview_order.",
      inputSchema: z.object({
        confirmationId: z.string().min(1).max(100),
        highValueConfirmed: optionalSearchBoolean,
      }).strict(),
      outputSchema: orderSchema,
    },
    async ({ confirmationId, highValueConfirmed }) => {
      const order = await services.orders.placeOrder(
        userId,
        confirmationId,
        highValueConfirmed,
      );
      return {
        structuredContent: {
          ...order,
          createdAt: order.createdAt.toISOString(),
        },
      };
    },
  );

  server.registerTool(
    "track_order",
    {
      description: "Get the authenticated user's order status.",
      inputSchema: z.object({ orderId: z.string().min(1).max(100) }).strict(),
      outputSchema: orderSchema,
    },
    async ({ orderId }) => {
      const order = await services.orders.trackOrder(userId, orderId);
      return {
        structuredContent: {
          ...order,
          createdAt: order.createdAt.toISOString(),
        },
      };
    },
  );

  server.registerTool(
    "cancel_order",
    {
      description: "Cancel the authenticated user's order while it is still cancellable.",
      inputSchema: z.object({ orderId: z.string().min(1).max(100) }).strict(),
      outputSchema: orderSchema,
    },
    async ({ orderId }) => {
      const order = await services.orders.cancelOrder(userId, orderId);
      return {
        structuredContent: {
          ...order,
          createdAt: order.createdAt.toISOString(),
        },
      };
    },
  );
}

function buildServer(authInfo: AuthInfo | undefined, services: McpServices): McpServer {
  const userId = authInfo?.clientId;
  if (!userId) {
    throw new UnauthorizedTokenError();
  }
  const server = new McpServer({ name: "twiggy-genie", version: "1.0.0" });
  registerTools(server, userId, services);
  return server;
}

export function createMcpRouter(auth: AuthService, services: McpServices): Router {
  const verifier: OAuthTokenVerifier = {
    async verifyAccessToken(token) {
      try {
        const userId = await auth.getUserIdFromBearerToken(`Bearer ${token}`);
        return {
          token,
          clientId: userId,
          scopes: [],
          expiresAt: Math.floor(Date.now() / 1000) + 60,
        };
      } catch (error) {
        if (error instanceof UnauthorizedTokenError) {
          throw new OAuthError(OAuthErrorCode.InvalidToken, error.message);
        }
        throw error;
      }
    },
  };
  const handler = createMcpHandler(({ authInfo }) => buildServer(authInfo, services));
  const handleMcp = toNodeHandler(handler);
  const router = Router();
  router.all(
    "/mcp",
    requireBearerAuth({ verifier }),
    (request, response) => {
      void handleMcp(request, response, request.body);
    },
  );
  return router;
}
