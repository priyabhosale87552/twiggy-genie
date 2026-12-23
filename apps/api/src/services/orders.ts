import {
  areAllergensSafe,
  calculateEtaMinutes,
  isDietSafe,
  isRestaurantOpen,
  type Coordinates,
} from "../domain/safety.js";
import {
  CartRestaurantMismatchError,
  OrderBudgetExceededError,
  MAX_BUDGET_LIMIT,
  RestaurantUnavailableError,
  UnsafeDishError,
  UserProfileNotFoundError,
  type UserProfile,
} from "./commerce.js";

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface OrderCartLine {
  dishId: string;
  restaurantId: string;
  restaurantCity: string;
  restaurantIsOpen: boolean;
  restaurantOpenHours: string;
  restaurantLat: number;
  restaurantLng: number;
  dishName: string;
  prepMinutes: number;
  vegType: unknown;
  jainFriendly: unknown;
  allergens: unknown;
  quantity: number;
  unitPrice: number;
}

export interface OrderCart {
  id: string;
  revision: number;
  items: OrderCartLine[];
}

export interface ConfirmationItem {
  dishId: string;
  quantity: number;
  unitPrice: number;
}

export interface OrderConfirmation {
  id: string;
  userId: string;
  cartId: string;
  cartRevision: number;
  totalPrice: number;
  budgetLimit: number | null;
  budgetIsOverride: boolean;
  expiresAt: Date;
  consumedAt: Date | null;
  hasOrder: boolean;
  items: ConfirmationItem[];
}

export interface OrderItem {
  dishId: string;
  dishName: string;
  quantity: number;
  unitPrice: number;
}

export interface StoredOrder {
  id: string;
  userId: string;
  confirmationId: string;
  totalPrice: number;
  createdAt: Date;
  storedStatus: OrderStatus;
  items: OrderItem[];
}

export interface OrderTransaction {
  loadProfile(userId: string): Promise<UserProfile | null>;
  lockCart(userId: string): Promise<OrderCart | null>;
  lockCartById(userId: string, cartId: string): Promise<OrderCart | null>;
  lockConfirmation(confirmationId: string): Promise<OrderConfirmation | null>;
  createConfirmation(
    userId: string,
    cart: OrderCart,
    totalPrice: number,
    budgetLimit: number | null,
    budgetIsOverride: boolean,
    createdAt: Date,
    expiresAt: Date,
  ): Promise<string>;
  createOrder(
    userId: string,
    confirmationId: string,
    totalPrice: number,
    createdAt: Date,
    items: OrderCartLine[],
  ): Promise<StoredOrder>;
  consumeConfirmation(confirmationId: string, consumedAt: Date): Promise<void>;
  clearCart(cartId: string, changedAt: Date): Promise<void>;
  lockOrder(userId: string, orderId: string): Promise<StoredOrder | null>;
  cancelOrder(orderId: string, cancelledAt: Date): Promise<void>;
}

export interface OrderStore {
  transaction<T>(work: (transaction: OrderTransaction) => Promise<T>): Promise<T>;
  loadProfile(userId: string): Promise<UserProfile | null>;
  listOrders(userId: string): Promise<StoredOrder[]>;
  getOrder(userId: string, orderId: string): Promise<StoredOrder | null>;
}

export interface OrderStatusTiming {
  acceptedAfterMs: number;
  preparingAfterMs: number;
  outForDeliveryAfterMs: number;
  deliveredAfterMs: number;
}

export interface OrderServiceOptions {
  cityCenters?: Readonly<Record<string, Coordinates>>;
  enforceHours?: boolean;
  now?: () => Date;
  statusTiming?: OrderStatusTiming;
}

export const DEFAULT_ORDER_STATUS_TIMING: OrderStatusTiming = {
  acceptedAfterMs: 60_000,
  preparingAfterMs: 180_000,
  outForDeliveryAfterMs: 600_000,
  deliveredAfterMs: 1_800_000,
};

export class EmptyCartError extends Error {
  constructor() {
    super("Cannot preview an empty cart.");
    this.name = "EmptyCartError";
  }
}

export class OrderConfirmationNotFoundError extends Error {
  constructor() {
    super("Confirmation id is invalid for this user.");
    this.name = "OrderConfirmationNotFoundError";
  }
}

export class OrderConfirmationOwnershipError extends Error {
  constructor() {
    super("Confirmation id is invalid for this user.");
    this.name = "OrderConfirmationOwnershipError";
  }
}

export class OrderConfirmationExpiredError extends Error {
  constructor() {
    super("Confirmation id has expired.");
    this.name = "OrderConfirmationExpiredError";
  }
}

export class OrderConfirmationUsedError extends Error {
  constructor() {
    super("Confirmation id has already been used.");
    this.name = "OrderConfirmationUsedError";
  }
}

export class CartChangedSincePreviewError extends Error {
  constructor() {
    super("Cart changed after the order preview.");
    this.name = "CartChangedSincePreviewError";
  }
}

export class OrderPriceChangedError extends Error {
  constructor() {
    super("Cart prices changed after the order preview.");
    this.name = "OrderPriceChangedError";
  }
}

export class HighValueConfirmationRequiredError extends Error {
  constructor() {
    super("A separate high-value confirmation is required for totals above 2000.");
    this.name = "HighValueConfirmationRequiredError";
  }
}

export class OrderNotFoundError extends Error {
  constructor() {
    super("Order was not found for this user.");
    this.name = "OrderNotFoundError";
  }
}

export class OrderNotCancellableError extends Error {
  constructor() {
    super("Only PLACED or ACCEPTED orders can be cancelled.");
    this.name = "OrderNotCancellableError";
  }
}

function assertStatusTiming(timing: OrderStatusTiming): void {
  const thresholds = [
    timing.acceptedAfterMs,
    timing.preparingAfterMs,
    timing.outForDeliveryAfterMs,
    timing.deliveredAfterMs,
  ];
  if (
    thresholds.some((threshold) => !Number.isFinite(threshold) || threshold < 0) ||
    thresholds.some((threshold, index) => index > 0 && threshold <= thresholds[index - 1]!)
  ) {
    throw new RangeError("Order status thresholds must be finite and strictly increasing.");
  }
}

export function deriveOrderStatus(
  order: Pick<StoredOrder, "createdAt" | "storedStatus">,
  now: Date,
  timing: OrderStatusTiming = DEFAULT_ORDER_STATUS_TIMING,
): OrderStatus {
  assertStatusTiming(timing);
  if (order.storedStatus === "CANCELLED") {
    return "CANCELLED";
  }
  if (!Number.isFinite(order.createdAt.getTime()) || !Number.isFinite(now.getTime())) {
    throw new RangeError("Order timestamps must be valid dates.");
  }

  const elapsed = Math.max(0, now.getTime() - order.createdAt.getTime());
  if (elapsed < timing.acceptedAfterMs) {
    return "PLACED";
  }
  if (elapsed < timing.preparingAfterMs) {
    return "ACCEPTED";
  }
  if (elapsed < timing.outForDeliveryAfterMs) {
    return "PREPARING";
  }
  if (elapsed < timing.deliveredAfterMs) {
    return "OUT_FOR_DELIVERY";
  }
  return "DELIVERED";
}

export function createOrderServices(store: OrderStore, options: OrderServiceOptions = {}) {
  const now = options.now ?? (() => new Date());
  const timing = options.statusTiming ?? DEFAULT_ORDER_STATUS_TIMING;
  assertStatusTiming(timing);

  async function requireProfile(userId: string): Promise<UserProfile> {
    const profile = await store.loadProfile(userId);
    if (!profile || !profile.city) {
      throw new UserProfileNotFoundError();
    }
    return profile;
  }

  async function requireTransactionProfile(
    transaction: OrderTransaction,
    userId: string,
  ): Promise<UserProfile> {
    const profile = await transaction.loadProfile(userId);
    if (!profile || !profile.city) {
      throw new UserProfileNotFoundError();
    }
    return profile;
  }

  function verifyCart(
    profile: UserProfile,
    cart: OrderCart,
    nowAt: Date,
  ): number {
    if (cart.items.length === 0) {
      throw new EmptyCartError();
    }
    if (new Set(cart.items.map((item) => item.restaurantId)).size !== 1) {
      throw new CartRestaurantMismatchError();
    }

    let totalPrice = 0;
    for (const item of cart.items) {
      if (
        item.restaurantCity !== profile.city ||
        !isRestaurantOpen(item.restaurantIsOpen, item.restaurantOpenHours, {
          enforceHours: options.enforceHours ?? false,
          now: nowAt,
        })
      ) {
        throw new RestaurantUnavailableError();
      }
      if (
        !isDietSafe(profile.diet, {
          veg_type: item.vegType,
          jain_friendly: item.jainFriendly,
        }) ||
        !areAllergensSafe(item.allergens, profile.allergens)
      ) {
        throw new UnsafeDishError();
      }
      if (
        !Number.isSafeInteger(item.quantity) ||
        item.quantity <= 0 ||
        !Number.isSafeInteger(item.unitPrice) ||
        item.unitPrice < 0
      ) {
        throw new RangeError("Cart contains an invalid quantity or price.");
      }
      totalPrice += item.quantity * item.unitPrice;
      if (!Number.isSafeInteger(totalPrice)) {
        throw new RangeError("Cart total exceeds the supported range.");
      }
    }

    return totalPrice;
  }

  function assertPricesMatchPreview(
    confirmation: OrderConfirmation,
    cart: OrderCart,
  ): void {
    const previewItems = new Map(confirmation.items.map((item) => [item.dishId, item]));
    if (
      previewItems.size !== cart.items.length ||
      cart.items.some((item) => {
        const previewItem = previewItems.get(item.dishId);
        return !previewItem || previewItem.quantity !== item.quantity;
      })
    ) {
      throw new CartChangedSincePreviewError();
    }

    if (cart.items.some((item) => previewItems.get(item.dishId)?.unitPrice !== item.unitPrice)) {
      throw new OrderPriceChangedError();
    }
  }

  function presentOrder(order: StoredOrder, currentTime: Date) {
    const status = deriveOrderStatus(order, currentTime, timing);
    const remainingMs = Math.max(0, timing.deliveredAfterMs - Math.max(0, currentTime.getTime() - order.createdAt.getTime()));
    return {
      id: order.id,
      confirmationId: order.confirmationId,
      status,
      etaMinutes: status === "DELIVERED" || status === "CANCELLED" ? 0 : Math.ceil(remainingMs / 60_000),
      total: order.totalPrice,
      createdAt: order.createdAt,
      items: order.items.map((item) => ({
        dishId: item.dishId,
        name: item.dishName,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        subtotal: item.quantity * item.unitPrice,
      })),
    };
  }

  async function previewOrder(userId: string, requestedBudget?: number) {
    return store.transaction(async (transaction) => {
      const profile = await requireTransactionProfile(transaction, userId);
      if (
        requestedBudget !== undefined &&
        (!Number.isSafeInteger(requestedBudget) ||
          requestedBudget < 0 ||
          requestedBudget > MAX_BUDGET_LIMIT)
      ) {
        throw new RangeError("Budget limit must be a non-negative 32-bit integer.");
      }
      const cart = await transaction.lockCart(userId);
      if (!cart || cart.items.length === 0) {
        throw new EmptyCartError();
      }

      const nowAt = now();
      const totalPrice = verifyCart(profile, cart, nowAt);
      const budgetIsOverride = requestedBudget !== undefined;
      const budgetLimit = requestedBudget ?? null;
      if (budgetLimit !== null && totalPrice > budgetLimit) {
        throw new OrderBudgetExceededError(budgetLimit);
      }
      const profileBudget = profile.budget ?? null;
      const cityCenter = options.cityCenters?.[profile.city];
      if (!cityCenter) {
        throw new Error(`City-center coordinates are required for ${profile.city}.`);
      }
      const etaMinutes = Math.max(...cart.items.map((item) => {
        const eta = calculateEtaMinutes(
          item.prepMinutes,
          { lat: item.restaurantLat, lng: item.restaurantLng },
          null,
          cityCenter,
        );
        if (eta === null) {
          throw new RangeError("Cart contains invalid delivery ETA data.");
        }
        return eta;
      }));
      const expiresAt = new Date(nowAt.getTime() + 10 * 60 * 1000);
      const confirmationId = await transaction.createConfirmation(
        userId,
        cart,
        totalPrice,
        budgetLimit,
        budgetIsOverride,
        nowAt,
        expiresAt,
      );
      return {
        confirmationId,
        cartRevision: cart.revision,
        total: totalPrice,
        etaMinutes,
        expiresAt,
        requiresHighValueConfirmation: totalPrice > 2000,
        profileBudget,
        exceedsProfileBudget: profileBudget !== null && totalPrice > profileBudget,
        items: cart.items.map((item) => ({
          dishId: item.dishId,
          name: item.dishName,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          subtotal: item.quantity * item.unitPrice,
        })),
      };
    });
  }

  async function placeOrder(
    userId: string,
    confirmationId: string,
    highValueConfirmed = false,
  ) {
    return store.transaction(async (transaction) => {
      const profile = await requireTransactionProfile(transaction, userId);
      const confirmation = await transaction.lockConfirmation(confirmationId);
      if (!confirmation) {
        throw new OrderConfirmationNotFoundError();
      }
      if (confirmation.userId !== userId) {
        throw new OrderConfirmationOwnershipError();
      }
      if (confirmation.consumedAt || confirmation.hasOrder) {
        throw new OrderConfirmationUsedError();
      }

      const nowAt = now();
      if (confirmation.expiresAt.getTime() <= nowAt.getTime()) {
        throw new OrderConfirmationExpiredError();
      }

      const cart = await transaction.lockCartById(userId, confirmation.cartId);
      if (!cart || cart.revision !== confirmation.cartRevision) {
        throw new CartChangedSincePreviewError();
      }
      const totalPrice = verifyCart(profile, cart, nowAt);
      assertPricesMatchPreview(confirmation, cart);
      if (totalPrice !== confirmation.totalPrice) {
        throw new OrderPriceChangedError();
      }
      const budgetLimit = confirmation.budgetIsOverride
        ? confirmation.budgetLimit
        : null;
      if (budgetLimit !== null && totalPrice > budgetLimit) {
        throw new OrderBudgetExceededError(budgetLimit);
      }
      if (totalPrice > 2000 && highValueConfirmed !== true) {
        throw new HighValueConfirmationRequiredError();
      }

      const order = await transaction.createOrder(
        userId,
        confirmation.id,
        totalPrice,
        nowAt,
        cart.items,
      );
      await transaction.consumeConfirmation(confirmation.id, nowAt);
      await transaction.clearCart(cart.id, nowAt);
      return presentOrder(order, nowAt);
    });
  }

  async function trackOrder(userId: string, orderId: string) {
    await requireProfile(userId);
    const order = await store.getOrder(userId, orderId);
    if (!order) {
      throw new OrderNotFoundError();
    }
    return presentOrder(order, now());
  }

  async function listOrders(userId: string) {
    await requireProfile(userId);
    const nowAt = now();
    const orders = await store.listOrders(userId);
    return orders.map((order) => presentOrder(order, nowAt));
  }

  async function cancelOrder(userId: string, orderId: string) {
    return store.transaction(async (transaction) => {
      await requireTransactionProfile(transaction, userId);
      const order = await transaction.lockOrder(userId, orderId);
      if (!order) {
        throw new OrderNotFoundError();
      }

      const nowAt = now();
      const status = deriveOrderStatus(order, nowAt, timing);
      if (status !== "PLACED" && status !== "ACCEPTED") {
        throw new OrderNotCancellableError();
      }

      await transaction.cancelOrder(order.id, nowAt);
      return presentOrder({ ...order, storedStatus: "CANCELLED" }, nowAt);
    });
  }

  return { previewOrder, placeOrder, trackOrder, listOrders, cancelOrder };
}
