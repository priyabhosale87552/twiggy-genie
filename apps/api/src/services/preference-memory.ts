import { RestaurantUnavailableError, type MenuResult, type createCommerceServices } from "./commerce.js";

export interface PreferenceHistoryRow {
  orderId: string;
  createdAt: Date;
  total: number;
  dishId: string;
  dishName: string;
  quantity: number;
  unitPrice: number;
  restaurantId: string | null;
  restaurantName: string | null;
  restaurantOpen: boolean | null;
  vegType: string | null;
  spiceLevel: number | null;
}

export interface PreferenceMemoryStore {
  listPreferenceHistory(userId: string): Promise<PreferenceHistoryRow[]>;
  clearPreferenceHistory(userId: string, clearedAt: Date): Promise<boolean>;
}

export interface PreferenceMemoryDish {
  dishId: string;
  name: string;
  restaurantId: string | null;
  restaurantName: string | null;
  quantityOrdered: number;
  orderCount: number;
}

export interface PreferenceMemory {
  hasHistory: boolean;
  mostOrderedDishes: PreferenceMemoryDish[];
  mostOrderedRestaurants: Array<{ restaurantId: string; name: string; orderCount: number; quantityOrdered: number }>;
  usualDiet: "veg" | "eggetarian" | "nonveg" | null;
  usualSpiceLevel: number | null;
  lastOrder: null | {
    createdAt: string;
    total: number;
    restaurantId: string | null;
    restaurantName: string | null;
    items: Array<{ dishId: string; name: string; quantity: number; unitPrice: number }>;
  };
  suggestion: null | {
    status: "available" | "unavailable";
    dishId: string;
    name: string;
    restaurantName: string | null;
    quantity: number;
    price: number | null;
    alternative: { dishId: string; name: string; restaurantName: string; price: number; etaMinutes: number } | null;
  };
}

type CommerceServices = ReturnType<typeof createCommerceServices>;

function timestamp(date: Date): number {
  const value = date.getTime();
  return Number.isFinite(value) ? value : 0;
}

export function createPreferenceMemoryService(
  store: PreferenceMemoryStore,
  commerce: CommerceServices,
  options: { now?: () => Date } = {},
) {
  const now = options.now ?? (() => new Date());

  async function getMemory(userId: string): Promise<PreferenceMemory> {
    const rows = await store.listPreferenceHistory(userId);
    if (rows.length === 0) {
      return {
        hasHistory: false,
        mostOrderedDishes: [],
        mostOrderedRestaurants: [],
        usualDiet: null,
        usualSpiceLevel: null,
        lastOrder: null,
        suggestion: null,
      };
    }

    const dishes = new Map<string, {
      dishId: string; name: string; restaurantId: string | null; restaurantName: string | null;
      quantityOrdered: number; orders: Set<string>; latest: number;
    }>();
    const restaurants = new Map<string, { restaurantId: string; name: string; orderIds: Set<string>; quantityOrdered: number }>();
    const dietCounts = new Map<string, number>();
    let spiceTotal = 0;
    let spiceWeight = 0;

    for (const row of rows) {
      const key = `${row.dishId}\0${row.restaurantId ?? ""}`;
      const dish = dishes.get(key) ?? {
        dishId: row.dishId, name: row.dishName, restaurantId: row.restaurantId,
        restaurantName: row.restaurantName, quantityOrdered: 0, orders: new Set<string>(), latest: timestamp(row.createdAt),
      };
      dish.quantityOrdered += row.quantity;
      dish.orders.add(row.orderId);
      dish.latest = Math.max(dish.latest, timestamp(row.createdAt));
      dishes.set(key, dish);

      if (row.restaurantId && row.restaurantName) {
        const restaurant = restaurants.get(row.restaurantId) ?? {
          restaurantId: row.restaurantId, name: row.restaurantName, orderIds: new Set<string>(), quantityOrdered: 0,
        };
        restaurant.orderIds.add(row.orderId);
        restaurant.quantityOrdered += row.quantity;
        restaurants.set(row.restaurantId, restaurant);
      }
      if (row.vegType === "veg" || row.vegType === "egg" || row.vegType === "nonveg") {
        dietCounts.set(row.vegType, (dietCounts.get(row.vegType) ?? 0) + row.quantity);
      }
      if (row.spiceLevel !== null && Number.isFinite(row.spiceLevel)) {
        spiceTotal += row.spiceLevel * row.quantity;
        spiceWeight += row.quantity;
      }
    }

    const rankedDishes = [...dishes.values()].sort((left, right) =>
      right.quantityOrdered - left.quantityOrdered || right.latest - left.latest || left.dishId.localeCompare(right.dishId),
    );
    const rankedRestaurants = [...restaurants.values()].sort((left, right) =>
      right.orderIds.size - left.orderIds.size || right.quantityOrdered - left.quantityOrdered,
    );
    const latestOrderId = rows[0]!.orderId;
    const latestRows = rows.filter((row) => row.orderId === latestOrderId);
    const latest = latestRows[0]!;
    const mostOrdered = rankedDishes[0]!;

    let suggestionStatus: "available" | "unavailable" = "unavailable";
    let currentPrice: number | null = null;
    let alternative: {
      dishId: string; name: string; restaurantName: string; price: number; etaMinutes: number;
    } | null = null;
    let currentMenu: MenuResult | null = null;
    if (mostOrdered.restaurantId) {
      try {
        currentMenu = await commerce.getMenu(userId, mostOrdered.restaurantId);
        const dish = currentMenu.dishes.find((item) => item.id === mostOrdered.dishId);
        if (dish) {
          suggestionStatus = "available";
          currentPrice = dish.price;
        }
      } catch (error) {
        if (!(error instanceof RestaurantUnavailableError)) throw error;
        currentMenu = null;
      }
    }
    if (suggestionStatus === "unavailable") {
      const result = await commerce.searchRestaurants(userId, { dishName: mostOrdered.name });
      const match = result.matchingDishes[0] ?? result.suggestions[0];
      if (match) {
        alternative = {
          dishId: match.dishId,
          name: match.name,
          restaurantName: match.restaurantName,
          price: match.price,
          etaMinutes: match.etaMinutes,
        };
      }
    }

    const usualQuantity = Math.max(1, Math.round(mostOrdered.quantityOrdered / mostOrdered.orders.size));
    const diet = [...dietCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const lastOrderItems = [...new Map(latestRows.map((row) => [row.dishId, {
      dishId: row.dishId, name: row.dishName, quantity: row.quantity, unitPrice: row.unitPrice,
    }])).values()];
    return {
      hasHistory: true,
      mostOrderedDishes: rankedDishes.slice(0, 5).map((dish): PreferenceMemoryDish => ({
          dishId: dish.dishId, name: dish.name, restaurantId: dish.restaurantId,
          restaurantName: dish.restaurantName, quantityOrdered: dish.quantityOrdered,
          orderCount: dish.orders.size,
        })),
      mostOrderedRestaurants: rankedRestaurants.slice(0, 5).map((restaurant) => ({
        restaurantId: restaurant.restaurantId, name: restaurant.name,
        orderCount: restaurant.orderIds.size, quantityOrdered: restaurant.quantityOrdered,
      })),
      usualDiet: diet === "veg" ? "veg" : diet === "nonveg" ? "nonveg" : diet === "egg" ? "eggetarian" : null,
      usualSpiceLevel: spiceWeight > 0 ? Math.round(spiceTotal / spiceWeight) : null,
      lastOrder: {
        createdAt: latest.createdAt.toISOString(),
        total: latest.total,
        restaurantId: latest.restaurantId,
        restaurantName: latest.restaurantName,
        items: lastOrderItems,
      },
      suggestion: {
        status: suggestionStatus,
        dishId: mostOrdered.dishId,
        name: mostOrdered.name,
        restaurantName: mostOrdered.restaurantName,
        quantity: usualQuantity,
        price: currentPrice,
        alternative,
      },
    };
  }

  async function clearMemory(userId: string): Promise<void> {
    const cleared = await store.clearPreferenceHistory(userId, now());
    if (!cleared) throw new Error("User profile was not found.");
  }

  return { getMemory, clearMemory };
}
