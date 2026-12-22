import { describe, expect, it } from "vitest";
import {
  CartRestaurantMismatchError,
  OrderBudgetExceededError,
  RestaurantUnavailableError,
  UnsafeDishError,
  UserProfileNotFoundError,
  type UserProfile,
} from "./commerce.js";
import {
  CartChangedSincePreviewError,
  createOrderServices,
  DEFAULT_ORDER_STATUS_TIMING,
  deriveOrderStatus,
  EmptyCartError,
  HighValueConfirmationRequiredError,
  OrderConfirmationExpiredError,
  OrderConfirmationNotFoundError,
  OrderConfirmationOwnershipError,
  OrderConfirmationUsedError,
  OrderNotCancellableError,
  OrderNotFoundError,
  OrderPriceChangedError,
  type OrderCart,
  type OrderCartLine,
  type OrderConfirmation,
  type OrderItem,
  type OrderStatusTiming,
  type OrderStore,
  type OrderTransaction,
  type StoredOrder,
} from "./orders.js";

const startTime = new Date("2026-12-21T10:00:00Z");
const shortTiming: OrderStatusTiming = {
  acceptedAfterMs: 1000,
  preparingAfterMs: 2000,
  outForDeliveryAfterMs: 3000,
  deliveredAfterMs: 4000,
};

function makeLine(overrides: Partial<OrderCartLine> = {}): OrderCartLine {
  return {
    dishId: "D0001",
    restaurantId: "R001",
    restaurantCity: "Bengaluru",
    restaurantIsOpen: true,
    restaurantOpenHours: "10:00-23:00",
    restaurantLat: 12.9716,
    restaurantLng: 77.5946,
    dishName: "Mysore Masala Dosa",
    prepMinutes: 20,
    vegType: "veg",
    jainFriendly: true,
    allergens: [],
    quantity: 1,
    unitPrice: 343,
    ...overrides,
  };
}

function copyCart(cart: OrderCart | undefined): OrderCart | null {
  return cart
    ? { ...cart, items: cart.items.map((item) => ({ ...item })) }
    : null;
}

function copyConfirmation(
  confirmation: OrderConfirmation | undefined,
): OrderConfirmation | null {
  return confirmation
    ? {
      ...confirmation,
      expiresAt: new Date(confirmation.expiresAt),
      consumedAt: confirmation.consumedAt ? new Date(confirmation.consumedAt) : null,
      items: confirmation.items.map((item) => ({ ...item })),
    }
    : null;
}

function copyOrder(order: StoredOrder | undefined): StoredOrder | null {
  return order
    ? {
      ...order,
      createdAt: new Date(order.createdAt),
      items: order.items.map((item) => ({ ...item })),
    }
    : null;
}

class MemoryOrderStore implements OrderStore, OrderTransaction {
  profiles = new Map<string, UserProfile>();
  carts = new Map<string, OrderCart>();
  confirmations = new Map<string, OrderConfirmation>();
  orders = new Map<string, StoredOrder>();
  private nextId = 1;

  constructor() {
    this.profiles.set("user-a", {
      city: "Bengaluru",
      diet: "veg",
      allergens: [],
    });
    this.profiles.set("user-b", {
      city: "Bengaluru",
      diet: "veg",
      allergens: [],
    });
    this.carts.set("user-a", {
      id: "cart-a",
      revision: 1,
      items: [makeLine()],
    });
  }

  async transaction<T>(work: (transaction: OrderTransaction) => Promise<T>): Promise<T> {
    return work(this);
  }

  async loadProfile(userId: string): Promise<UserProfile | null> {
    return this.profiles.get(userId) ?? null;
  }

  async lockCart(userId: string): Promise<OrderCart | null> {
    return copyCart(this.carts.get(userId));
  }

  async lockCartById(userId: string, cartId: string): Promise<OrderCart | null> {
    const cart = this.carts.get(userId);
    return cart?.id === cartId ? copyCart(cart) : null;
  }

  async lockConfirmation(confirmationId: string): Promise<OrderConfirmation | null> {
    return copyConfirmation(this.confirmations.get(confirmationId));
  }

  async createConfirmation(
    userId: string,
    cart: OrderCart,
    totalPrice: number,
    budgetLimit: number | null,
    budgetIsOverride: boolean,
    _createdAt: Date,
    expiresAt: Date,
  ): Promise<string> {
    const id = `confirmation-${this.nextId++}`;
    this.confirmations.set(id, {
      id,
      userId,
      cartId: cart.id,
      cartRevision: cart.revision,
      totalPrice,
      budgetLimit,
      budgetIsOverride,
      expiresAt,
      consumedAt: null,
      hasOrder: false,
      items: cart.items.map((item) => ({
        dishId: item.dishId,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
      })),
    });
    return id;
  }

  async createOrder(
    userId: string,
    confirmationId: string,
    totalPrice: number,
    createdAt: Date,
    lines: OrderCartLine[],
  ): Promise<StoredOrder> {
    const id = `order-${this.nextId++}`;
    const items: OrderItem[] = lines.map((line) => ({
      dishId: line.dishId,
      dishName: line.dishName,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
    }));
    const order: StoredOrder = {
      id,
      userId,
      confirmationId,
      totalPrice,
      createdAt,
      storedStatus: "PLACED",
      items,
    };
    this.orders.set(id, order);
    return copyOrder(order)!;
  }

  async consumeConfirmation(confirmationId: string, consumedAt: Date): Promise<void> {
    const confirmation = this.confirmations.get(confirmationId);
    if (confirmation) {
      confirmation.consumedAt = consumedAt;
      confirmation.hasOrder = true;
    }
  }

  async clearCart(cartId: string): Promise<void> {
    const cart = [...this.carts.values()].find((item) => item.id === cartId);
    if (cart) {
      cart.items = [];
      cart.revision += 1;
    }
  }

  async lockOrder(userId: string, orderId: string): Promise<StoredOrder | null> {
    const order = this.orders.get(orderId);
    return order?.userId === userId ? copyOrder(order) : null;
  }

  async cancelOrder(orderId: string): Promise<void> {
    const order = this.orders.get(orderId);
    if (order) {
      order.storedStatus = "CANCELLED";
    }
  }

  async getOrder(userId: string, orderId: string): Promise<StoredOrder | null> {
    return this.lockOrder(userId, orderId);
  }

  async listOrders(userId: string): Promise<StoredOrder[]> {
    return [...this.orders.values()]
      .filter((order) => order.userId === userId)
      .map((order) => copyOrder(order)!);
  }
}

function makeFixture() {
  const store = new MemoryOrderStore();
  let currentTime = new Date(startTime);
  const services = createOrderServices(store, {
    cityCenters: { Bengaluru: { lat: 12.9716, lng: 77.5946 } },
    now: () => new Date(currentTime),
    statusTiming: shortTiming,
  });
  return {
    store,
    services,
    setNow(value: Date) {
      currentTime = new Date(value);
    },
  };
}

async function preview(fixture: ReturnType<typeof makeFixture>): Promise<string> {
  return (await fixture.services.previewOrder("user-a")).confirmationId;
}

describe("order services", () => {
  it("creates a user- and revision-bound preview with a ten-minute expiry", async () => {
    const fixture = makeFixture();
    const result = await fixture.services.previewOrder("user-a");

    expect(result).toMatchObject({
      cartRevision: 1,
      total: 343,
      etaMinutes: 20,
      requiresHighValueConfirmation: false,
      items: [{ dishId: "D0001", quantity: 1, unitPrice: 343 }],
    });
    expect(result.expiresAt.getTime() - startTime.getTime()).toBe(10 * 60 * 1000);
    expect(fixture.store.confirmations.get(result.confirmationId)).toMatchObject({
      userId: "user-a",
      cartId: "cart-a",
      cartRevision: 1,
    });
  });

  it("rejects preview for a missing profile or empty cart", async () => {
    const noProfile = makeFixture();
    await expect(noProfile.services.previewOrder("missing"))
      .rejects.toBeInstanceOf(UserProfileNotFoundError);

    const empty = makeFixture();
    empty.store.carts.get("user-a")!.items = [];
    await expect(empty.services.previewOrder("user-a"))
      .rejects.toBeInstanceOf(EmptyCartError);
  });

  it.each([
    ["unsafe diet", { vegType: "egg" }, {}, UnsafeDishError],
    ["allergen", { allergens: ["dairy", "peanut"] }, { allergens: ["peanut"] }, UnsafeDishError],
    ["closed restaurant", { restaurantIsOpen: false }, {}, RestaurantUnavailableError],
    ["multiple restaurants", { restaurantId: "R002" }, {}, CartRestaurantMismatchError],
  ])("rejects preview with %s", async (_label, lineChange, profileChange, ErrorType) => {
    const fixture = makeFixture();
    Object.assign(fixture.store.carts.get("user-a")!.items[0]!, lineChange);
    Object.assign(fixture.store.profiles.get("user-a")!, profileChange);
    if (_label === "multiple restaurants") {
      fixture.store.carts.get("user-a")!.items.push(makeLine({ dishId: "D0002" }));
    }

    await expect(fixture.services.previewOrder("user-a"))
      .rejects.toBeInstanceOf(ErrorType);
  });

  it("rejects a missing, other-user, or expired confirmation", async () => {
    const fixture = makeFixture();
    await expect(fixture.services.placeOrder("user-a", "missing"))
      .rejects.toBeInstanceOf(OrderConfirmationNotFoundError);

    const confirmationId = await preview(fixture);
    await expect(fixture.services.placeOrder("user-b", confirmationId))
      .rejects.toBeInstanceOf(OrderConfirmationOwnershipError);

    const confirmation = fixture.store.confirmations.get(confirmationId)!;
    confirmation.expiresAt = new Date(startTime.getTime());
    await expect(fixture.services.placeOrder("user-a", confirmationId))
      .rejects.toBeInstanceOf(OrderConfirmationExpiredError);
  });

  it("rejects used confirmations and cart revisions changed after preview", async () => {
    const used = makeFixture();
    const usedId = await preview(used);
    await used.services.placeOrder("user-a", usedId);
    await expect(used.services.placeOrder("user-a", usedId))
      .rejects.toBeInstanceOf(OrderConfirmationUsedError);

    const changed = makeFixture();
    const changedId = await preview(changed);
    changed.store.carts.get("user-a")!.revision += 1;
    await expect(changed.services.placeOrder("user-a", changedId))
      .rejects.toBeInstanceOf(CartChangedSincePreviewError);
  });

  it("rechecks cart lines, current prices, profile diet, allergens, and restaurant open status", async () => {
    const changedLines = makeFixture();
    const changedLinesId = await preview(changedLines);
    changedLines.store.carts.get("user-a")!.items[0]!.quantity = 2;
    await expect(changedLines.services.placeOrder("user-a", changedLinesId))
      .rejects.toBeInstanceOf(CartChangedSincePreviewError);

    const changedPrice = makeFixture();
    const changedPriceId = await preview(changedPrice);
    changedPrice.store.carts.get("user-a")!.items[0]!.unitPrice += 1;
    await expect(changedPrice.services.placeOrder("user-a", changedPriceId))
      .rejects.toBeInstanceOf(OrderPriceChangedError);

    const changedDiet = makeFixture();
    const changedDietId = await preview(changedDiet);
    changedDiet.store.carts.get("user-a")!.items[0]!.vegType = "egg";
    await expect(changedDiet.services.placeOrder("user-a", changedDietId))
      .rejects.toBeInstanceOf(UnsafeDishError);

    const changedAllergens = makeFixture();
    const changedAllergenId = await preview(changedAllergens);
    changedAllergens.store.carts.get("user-a")!.items[0]!.allergens = ["dairy", "peanut"];
    changedAllergens.store.profiles.get("user-a")!.allergens = ["peanut"];
    await expect(changedAllergens.services.placeOrder("user-a", changedAllergenId))
      .rejects.toBeInstanceOf(UnsafeDishError);

    const closed = makeFixture();
    const closedId = await preview(closed);
    closed.store.carts.get("user-a")!.items[0]!.restaurantIsOpen = false;
    await expect(closed.services.placeOrder("user-a", closedId))
      .rejects.toBeInstanceOf(RestaurantUnavailableError);
  });

  it("requires the separate high-value flag above 2000, but not at 2000", async () => {
    const highValue = makeFixture();
    highValue.store.carts.get("user-a")!.items[0]!.unitPrice = 2001;
    const highPreview = await highValue.services.previewOrder("user-a");
    expect(highPreview.requiresHighValueConfirmation).toBe(true);
    await expect(highValue.services.placeOrder("user-a", highPreview.confirmationId))
      .rejects.toBeInstanceOf(HighValueConfirmationRequiredError);
    await expect(highValue.services.placeOrder(
      "user-a",
      highPreview.confirmationId,
      true,
    )).resolves.toMatchObject({ total: 2001, status: "PLACED" });

    const boundary = makeFixture();
    boundary.store.carts.get("user-a")!.items[0]!.unitPrice = 2000;
    const boundaryPreview = await boundary.services.previewOrder("user-a");
    expect(boundaryPreview.requiresHighValueConfirmation).toBe(false);
    await expect(boundary.services.placeOrder("user-a", boundaryPreview.confirmationId))
      .resolves.toMatchObject({ total: 2000 });
  });

  it("warns on profile budget but enforces stated limits at preview and placement", async () => {
    const profileBudget = makeFixture();
    profileBudget.store.profiles.get("user-a")!.budget = 300;
    profileBudget.store.carts.get("user-a")!.items[0]!.unitPrice = 301;
    const profilePreview = await profileBudget.services.previewOrder("user-a");
    expect(profilePreview).toMatchObject({
      total: 301,
      profileBudget: 300,
      exceedsProfileBudget: true,
      requiresHighValueConfirmation: false,
    });
    await expect(
      profileBudget.services.placeOrder("user-a", profilePreview.confirmationId),
    ).resolves.toMatchObject({ total: 301 });

    const explicitBudget = makeFixture();
    explicitBudget.store.profiles.get("user-a")!.budget = 300;
    const preview = await explicitBudget.services.previewOrder("user-a", 500);
    expect(preview).toMatchObject({
      total: 343,
      profileBudget: 300,
      exceedsProfileBudget: true,
    });
    await expect(
      explicitBudget.services.placeOrder("user-a", preview.confirmationId),
    ).resolves.toMatchObject({ total: 343 });

    const statedBudget = makeFixture();
    await expect(
      statedBudget.services.previewOrder("user-a", 300),
    ).rejects.toBeInstanceOf(OrderBudgetExceededError);

    const stricterStoredLimit = makeFixture();
    const highLimitPreview = await stricterStoredLimit.services.previewOrder("user-a", 500);
    const confirmation = stricterStoredLimit.store.confirmations.get(
      highLimitPreview.confirmationId,
    )!;
    confirmation.budgetLimit = 300;
    await expect(
      stricterStoredLimit.services.placeOrder("user-a", highLimitPreview.confirmationId),
    ).rejects.toBeInstanceOf(OrderBudgetExceededError);
  });

  it("tracks only the user's order and derives status from elapsed time", async () => {
    const fixture = makeFixture();
    const confirmationId = await preview(fixture);
    const order = await fixture.services.placeOrder("user-a", confirmationId);

    await expect(fixture.services.trackOrder("user-b", order.id))
      .rejects.toBeInstanceOf(OrderNotFoundError);
    await expect(fixture.services.trackOrder("user-a", "missing"))
      .rejects.toBeInstanceOf(OrderNotFoundError);

    fixture.setNow(new Date(startTime.getTime() + 1500));
    await expect(fixture.services.trackOrder("user-a", order.id))
      .resolves.toMatchObject({ status: "ACCEPTED" });
    fixture.setNow(new Date(startTime.getTime() + 2500));
    await expect(fixture.services.trackOrder("user-a", order.id))
      .resolves.toMatchObject({ status: "PREPARING" });
    fixture.setNow(new Date(startTime.getTime() + 3500));
    await expect(fixture.services.trackOrder("user-a", order.id))
      .resolves.toMatchObject({ status: "OUT_FOR_DELIVERY" });
    fixture.setNow(new Date(startTime.getTime() + 4500));
    await expect(fixture.services.trackOrder("user-a", order.id))
      .resolves.toMatchObject({ status: "DELIVERED" });
  });

  it("lists only the user's orders with current simulated statuses", async () => {
    const fixture = makeFixture();
    const confirmationId = await preview(fixture);
    const order = await fixture.services.placeOrder("user-a", confirmationId);

    await expect(fixture.services.listOrders("user-b")).resolves.toEqual([]);
    await expect(fixture.services.listOrders("user-a"))
      .resolves.toMatchObject([{ id: order.id, status: "PLACED", total: 343 }]);

    fixture.setNow(new Date(startTime.getTime() + 1500));
    await expect(fixture.services.listOrders("user-a"))
      .resolves.toMatchObject([{ id: order.id, status: "ACCEPTED" }]);
  });

  it("cancels PLACED and ACCEPTED orders, but rejects later states", async () => {
    const placed = makeFixture();
    const placedId = await preview(placed);
    const order = await placed.services.placeOrder("user-a", placedId);
    await expect(placed.services.cancelOrder("user-a", order.id))
      .resolves.toMatchObject({ status: "CANCELLED" });
    await expect(placed.services.trackOrder("user-a", order.id))
      .resolves.toMatchObject({ status: "CANCELLED" });
    await expect(placed.services.cancelOrder("user-a", "missing"))
      .rejects.toBeInstanceOf(OrderNotFoundError);

    const accepted = makeFixture();
    const acceptedId = await preview(accepted);
    const acceptedOrder = await accepted.services.placeOrder("user-a", acceptedId);
    accepted.setNow(new Date(startTime.getTime() + 1500));
    await expect(accepted.services.cancelOrder("user-a", acceptedOrder.id))
      .resolves.toMatchObject({ status: "CANCELLED" });

    const delivered = makeFixture();
    const deliveredId = await preview(delivered);
    const deliveredOrder = await delivered.services.placeOrder("user-a", deliveredId);
    delivered.setNow(new Date(startTime.getTime() + 4500));
    await expect(delivered.services.cancelOrder("user-a", deliveredOrder.id))
      .rejects.toBeInstanceOf(OrderNotCancellableError);
  });

  it("rejects invalid order status timing", () => {
    expect(() => createOrderServices(new MemoryOrderStore(), {
      statusTiming: DEFAULT_ORDER_STATUS_TIMING,
    })).not.toThrow();
    expect(() => createOrderServices(new MemoryOrderStore(), {
      statusTiming: {
        acceptedAfterMs: 10,
        preparingAfterMs: 10,
        outForDeliveryAfterMs: 30,
        deliveredAfterMs: 40,
      },
    })).toThrow(RangeError);
  });
});
