import { describe, expect, it, vi } from "vitest";
import { RestaurantUnavailableError } from "./commerce.js";
import { createPreferenceMemoryService, type PreferenceHistoryRow } from "./preference-memory.js";

function row(userDish: string, restaurantId = "R001"): PreferenceHistoryRow {
  return {
    orderId: `order-${userDish}`,
    createdAt: new Date("2026-12-23T10:00:00Z"),
    total: 420,
    dishId: userDish,
    dishName: userDish,
    quantity: 1,
    unitPrice: 420,
    restaurantId,
    restaurantName: restaurantId === "R001" ? "Paneer Place" : "Dosa House",
    restaurantOpen: true,
    vegType: "veg",
    spiceLevel: 3,
  };
}

function makeMemory(rowsForUser: Record<string, PreferenceHistoryRow[]>, config?: {
  getMenu?: (userId: string, restaurantId: string) => Promise<{ restaurant: never; dishes: Array<{ id: string; price: number }> }>;
  searchRestaurants?: (userId: string) => Promise<unknown>;
}) {
  const store = {
    listPreferenceHistory: vi.fn(async (userId: string) => rowsForUser[userId] ?? []),
    clearPreferenceHistory: vi.fn(async () => true),
  };
  const commerce = {
    getMenu: vi.fn(config?.getMenu ?? (async () => ({
      restaurant: {} as never,
      dishes: [{ id: rowsForUser["user-a"]?.[0]?.dishId ?? "D1", price: 500 }],
    }))),
    searchRestaurants: vi.fn(config?.searchRestaurants ?? (async () => ({ matchingDishes: [], suggestions: [] }))),
  };
  return {
    service: createPreferenceMemoryService(store, commerce as never, { now: () => new Date("2026-12-24T00:00:00Z") }),
    store,
    commerce,
  };
}

describe("per-user preference memory", () => {
  it("marks a previously ordered dish unavailable when the current safe menu excludes it and offers a safe alternative", async () => {
    const { service, commerce } = makeMemory({ "user-a": [row("D-OLD")] }, {
      getMenu: async () => ({ restaurant: {} as never, dishes: [{ id: "D-OTHER", price: 300 }] }),
      searchRestaurants: async () => ({
        matchingDishes: [],
        suggestions: [{ dishId: "D-SAFE", name: "Safer Paneer", restaurantName: "Paneer Place", price: 320, etaMinutes: 20 }],
      }),
    });

    const memory = await service.getMemory("user-a");
    expect(memory.suggestion).toMatchObject({ status: "unavailable", name: "D-OLD" });
    expect(memory.suggestion?.alternative).toMatchObject({ dishId: "D-SAFE", name: "Safer Paneer" });
    expect(commerce.getMenu).toHaveBeenCalledWith("user-a", "R001");
    expect(commerce.searchRestaurants).toHaveBeenCalledWith("user-a", { dishName: "D-OLD" });
  });

  it("treats a closed usual restaurant as unavailable and returns a current alternative", async () => {
    const { service } = makeMemory({ "user-a": [row("D-OLD")] }, {
      getMenu: async () => { throw new RestaurantUnavailableError(); },
      searchRestaurants: async () => ({
        matchingDishes: [{ dishId: "D-ALT", name: "Local Alternative", restaurantName: "Open Place", price: 280, etaMinutes: 18 }],
        suggestions: [],
      }),
    });

    await expect(service.getMemory("user-a")).resolves.toMatchObject({
      suggestion: { status: "unavailable", alternative: { dishId: "D-ALT" } },
    });
  });

  it("returns no suggestion for a new user with no order history", async () => {
    const { service, commerce } = makeMemory({});
    await expect(service.getMemory("new-user")).resolves.toEqual({
      hasHistory: false,
      mostOrderedDishes: [],
      mostOrderedRestaurants: [],
      usualDiet: null,
      usualSpiceLevel: null,
      lastOrder: null,
      suggestion: null,
    });
    expect(commerce.getMenu).not.toHaveBeenCalled();
  });

  it("loads and clears each user's memory using only that user id", async () => {
    const { service, store, commerce } = makeMemory({
      "user-a": [row("D-A", "R001")],
      "user-b": [row("D-B", "R002")],
    });
    commerce.getMenu.mockImplementation(async (_userId: string, restaurantId: string) => ({
      restaurant: {} as never,
      dishes: [{ id: restaurantId === "R001" ? "D-A" : "D-B", price: 500 }],
    }));

    const [memoryA, memoryB] = await Promise.all([
      service.getMemory("user-a"),
      service.getMemory("user-b"),
    ]);
    expect(memoryA.suggestion?.dishId).toBe("D-A");
    expect(memoryB.suggestion?.dishId).toBe("D-B");
    await service.clearMemory("user-b");
    expect(store.clearPreferenceHistory).toHaveBeenCalledWith("user-b", new Date("2026-12-24T00:00:00Z"));
  });
});
