import { describe, expect, it } from "vitest";
import {
  CartRestaurantMismatchError,
  createCommerceServices,
  OrderBudgetExceededError,
  RestaurantUnavailableError,
  UnsafeDishError,
  UserProfileNotFoundError,
  type CartItemRecord,
  type CartRecord,
  type CommerceStore,
  type DishRecord,
  type RestaurantRecord,
  type UserProfile,
} from "./commerce.js";

const bengaluruCenter = { lat: 12.9716, lng: 77.5946 };

function makeRestaurant(
  id: string,
  overrides: Partial<RestaurantRecord> = {},
): RestaurantRecord {
  return {
    id,
    name: `Restaurant ${id}`,
    city: "Bengaluru",
    cuisine: "North Indian",
    lat: bengaluruCenter.lat,
    lng: bengaluruCenter.lng,
    rating: 4.8,
    open_hours: "10:00-23:00",
    is_open: true,
    price_band: 2,
    ...overrides,
  };
}

function makeDish(
  id: string,
  restaurantId: string,
  overrides: Partial<DishRecord> = {},
): DishRecord {
  return {
    id,
    restaurant_id: restaurantId,
    name: `Dish ${id}`,
    veg_type: "veg",
    jain_friendly: true,
    spice_level: 2,
    allergens: [],
    price: 120,
    prep_minutes: 10,
    rating: 4.5,
    ...overrides,
  };
}

class MemoryCommerceStore implements CommerceStore {
  profiles = new Map<string, UserProfile>();
  restaurants: RestaurantRecord[] = [];
  dishes: DishRecord[] = [];
  carts = new Map<string, CartItemRecord[]>();

  async loadProfile(userId: string): Promise<UserProfile | null> {
    return this.profiles.get(userId) ?? null;
  }

  async listRestaurants(city: string): Promise<RestaurantRecord[]> {
    return this.restaurants.filter((restaurant) => restaurant.city === city);
  }

  async getRestaurant(restaurantId: string): Promise<RestaurantRecord | null> {
    return this.restaurants.find((restaurant) => restaurant.id === restaurantId) ?? null;
  }

  async listDishes(restaurantIds: string[]): Promise<DishRecord[]> {
    return this.dishes.filter((dish) => restaurantIds.includes(dish.restaurant_id));
  }

  async getDish(dishId: string): Promise<DishRecord | null> {
    return this.dishes.find((dish) => dish.id === dishId) ?? null;
  }

  async getCart(userId: string): Promise<CartRecord | null> {
    const items = this.carts.get(userId) ?? [];
    return items.length > 0 ? { items: [...items] } : null;
  }

  async setCartQuantity(
    userId: string,
    restaurantId: string,
    dishId: string,
    quantity: number,
    budgetLimit: number | null = null,
  ): Promise<void> {
    const items = this.carts.get(userId) ?? [];
    const currentItem = items.find((item) => item.dishId === dishId);

    if (quantity === 0) {
      this.carts.set(
        userId,
        items.filter((item) =>
          item.dishId !== dishId || item.restaurantId !== restaurantId,
        ),
      );
      return;
    }

    if (items.some((item) => item.restaurantId !== restaurantId)) {
      throw new CartRestaurantMismatchError();
    }

    const dish = this.dishes.find((item) =>
      item.id === dishId && item.restaurant_id === restaurantId,
    );
    const restaurant = this.restaurants.find((item) => item.id === restaurantId);
    if (!dish || !restaurant) {
      throw new Error("Missing test fixture.");
    }

    const newItem: CartItemRecord = {
      dishId,
      restaurantId,
      restaurantCity: restaurant.city,
      restaurantIsOpen: restaurant.is_open,
      restaurantOpenHours: restaurant.open_hours,
      name: dish.name,
      quantity,
      unitPrice: dish.price,
      vegType: dish.veg_type,
      jainFriendly: dish.jain_friendly,
      allergens: dish.allergens,
    };
    const nextItems = currentItem
      ? items.map((item) => item.dishId === dishId ? newItem : item)
      : [...items, newItem];
    const total = nextItems.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
    if (budgetLimit !== null && total > budgetLimit) {
      throw new OrderBudgetExceededError(budgetLimit);
    }
    this.carts.set(userId, nextItems);
  }
}

function makeStore(): MemoryCommerceStore {
  const store = new MemoryCommerceStore();
  store.profiles.set("user-a", {
    city: "Bengaluru",
    diet: "veg",
    allergens: ["peanut"],
  });
  store.profiles.set("user-b", {
    city: "Bengaluru",
    diet: "nonveg",
    allergens: [],
  });
  store.restaurants = [
    makeRestaurant("R001"),
    makeRestaurant("R002", { name: "Other Restaurant", cuisine: "Chinese" }),
    makeRestaurant("R003", { is_open: false }),
    makeRestaurant("R004", { city: "Pune" }),
  ];
  store.dishes = [
    makeDish("D0001", "R001"),
    makeDish("D0002", "R001", {
      name: "Peanut Dish",
      allergens: ["dairy", "peanut"],
      price: 100,
    }),
    makeDish("D0003", "R001", {
      name: "Egg Dish",
      veg_type: "egg",
      jain_friendly: false,
      price: 300,
      spice_level: 5,
    }),
    makeDish("D0004", "R002"),
    makeDish("D0005", "R003"),
    makeDish("D0006", "R004", { restaurant_id: "R004" }),
  ];
  return store;
}

function makeServices(store: CommerceStore = makeStore()) {
  return createCommerceServices(store, {
    cityCenters: { Bengaluru: bengaluruCenter, Pune: bengaluruCenter },
    now: () => new Date("2026-12-21T12:00:00Z"),
  });
}

describe("commerce services", () => {
  it("searches only restaurants with safe dishes matching cuisine, veg, price, rating, spice, and ETA", async () => {
    const services = makeServices();
    const results = await services.searchRestaurants("user-a", {
      cuisine: "north indian",
      veg: true,
      minPrice: 100,
      maxPrice: 150,
      minRating: 4.5,
      maxSpiceLevel: 3,
      maxEtaMinutes: 15,
    });

    expect(results.restaurants).toHaveLength(1);
    expect(results.restaurants[0]).toMatchObject({
      id: "R001",
      eta_minutes: 10,
    });
    expect(results.restaurants[0]).not.toHaveProperty("description");
  });

  it("uses the same eligibility rules for Pune search, menus, suggestions, and add-to-cart", async () => {
    const store = makeStore();
    store.profiles.set("user-a", { city: "Pune", diet: "veg", allergens: ["peanut"] });
    store.restaurants = [
      makeRestaurant("R001", { city: "Pune", name: "Pune North" }),
      makeRestaurant("R002", { city: "Pune", name: "Pune East" }),
      makeRestaurant("R003", { city: "Pune", is_open: false, name: "Closed Pune" }),
    ];
    store.dishes = [
      makeDish("D1001", "R001", { name: "Spicy Veg Dish", spice_level: 4, price: 280 }),
      makeDish("D1002", "R001", { name: "Peanut Dish", spice_level: 4, allergens: ["peanut"] }),
      makeDish("D1003", "R001", { name: "Mild Veg Dish", spice_level: 2 }),
      makeDish("D1004", "R001", { name: "Over Budget Dish", spice_level: 4, price: 301 }),
      makeDish("D1005", "R002", { name: "Other Safe Dish", spice_level: 3, price: 250 }),
      makeDish("D1006", "R003", { name: "Closed Dish", spice_level: 5, price: 200 }),
    ];
    const services = makeServices(store);
    const listed = await services.searchRestaurants("user-a", {
      dishName: "Spicy Veg Dish", veg: true, maxPrice: 300, minSpiceLevel: 3,
    });
    const menu = await services.getMenu("user-a", "R001", { budgetLimit: 300, minSpiceLevel: 3 });
    const suggestions = await services.searchRestaurants("user-a", {
      dishName: "unlisted spicy dish", maxPrice: 300, minSpiceLevel: 3,
    });
    const optionIds = [
      ...listed.matchingDishes.map((dish) => dish.dishId),
      ...menu.dishes.map((dish) => dish.id),
      ...suggestions.suggestions.map((dish) => dish.dishId),
    ];
    expect(optionIds).toEqual(expect.arrayContaining(["D1001", "D1005"]));
    expect(menu.dishes.map((dish) => dish.id)).toEqual(["D1001"]);
    expect(listed.matchingDishes.every((dish) => dish.price <= 300 && dish.spiceLevel >= 3)).toBe(true);
    expect(suggestions.suggestions.every((dish) => dish.price <= 300 && dish.spiceLevel >= 3)).toBe(true);
    for (const dishId of [...new Set(optionIds)]) {
      await expect(services.setCartQuantity("user-a", undefined, dishId, 1, 300))
        .resolves.toMatchObject({ items: [expect.objectContaining({ dishId })] });
      await services.setCartQuantity("user-a", undefined, dishId, 0);
    }
    expect(listed.restaurants.map((restaurant) => restaurant.id)).toEqual(["R001"]);
  });

  it("filters out dishes below the requested minimum spice level", async () => {
    const result = await makeServices().searchRestaurants("user-a", {
      minSpiceLevel: 3,
    });
    expect(result.restaurants).toEqual([]);
    expect(result.matchingDishes).toEqual([]);
    expect(result.suggestions).toEqual([]);
  });

  it("searches safe local menus by requested dish name", async () => {
    const services = makeServices();

    await expect(services.searchRestaurants("user-a", { dishName: "dish d0001" }))
      .resolves.toMatchObject({
        restaurants: [{ id: "R001" }],
        matchingDishes: [{ dishId: "D0001", matchType: "exact" }],
        dishSearchStatus: "matched",
      });
    const unsafeMatch = await services.searchRestaurants("user-a", { dishName: "Peanut Dish" });
    expect(unsafeMatch.dishSearchStatus).toBe("no_match");
    expect(unsafeMatch.suggestions.map((dish) => dish.name)).not.toContain("Peanut Dish");
    const hindiAllergenTrap = await services.searchRestaurants("user-a", { dishName: "मूंगफली" });
    expect(hindiAllergenTrap.dishSearchStatus).toBe("no_match");
    expect(hindiAllergenTrap.matchingDishes).toEqual([]);

    const noMatch = await services.searchRestaurants("user-a", { dishName: "not on a menu" });
    expect(noMatch.dishSearchStatus).toBe("no_match");
    expect(noMatch.hasNearMatches).toBe(false);
    expect(noMatch.suggestions.length).toBeGreaterThan(0);
    expect(noMatch.message).toContain("suggested below");
    await expect(services.searchRestaurants("user-a", { dishName: "  " }))
      .rejects.toThrow("dishName must contain 1 to 100 characters.");
    await expect(services.searchRestaurants("user-a", { dishName: "!!!" }))
      .rejects.toThrow("dishName must contain 1 to 100 characters.");
  });

  it.each([
    ["छोले भटूरे", "Chole Bhature"],
    ["छोले भटूरे स्पेशल ऑर्डर करो", "Chole Bhature"],
    ["छोले भठूरे", "Chole Bhature"],
    ["कड़ाही पनीर", "Kadai Paneer"],
    ["बिरयानी", "Biryani"],
    ["दोसा", "Dosa"],
    ["इडली", "Idli"],
    ["वड़ा पाव", "Vada Pav"],
    ["पाव भाजी", "Pav Bhaji"],
    ["पानी पूरी", "Pani Puri"],
    ["दाल मखनी", "Dal Makhani"],
    ["गुलाब जामुन", "Gulab Jamun"],
    ["रसमलाई", "Rasmalai"],
    ["kadai paneer", "Kadhai Paneer (Regular)"],
    ["kadhai paneer", "Kadai Paneer"],
    ["karahi paneer", "Kadai Paneer"],
    ["paneer biriyani", "Paneer Biryani"],
    ["dosai", "Dosa"],
    ["idly", "Idli"],
    ["jilebi", "Jalebi"],
    ["laddoo", "Laddu"],
    ["chana bhatura", "Chole Bhature"],
    ["gol gappe", "Pani Puri"],
  ])("normalizes dish spelling variants: %s", async (query, dishName) => {
    const store = makeStore();
    store.dishes = [makeDish("D1001", "R001", { name: dishName })];

    const result = await makeServices(store).searchRestaurants("user-a", {
      dishName: query,
    });

    expect(result).toMatchObject({
      restaurants: [{ id: "R001" }],
      matchingDishes: [{ dishId: "D1001", name: dishName, matchType: "exact" }],
      dishSearchStatus: "matched",
      suggestions: [],
    });
  });

  it("uses bounded fuzzy matching and suggests safe local dishes for a truly missing name", async () => {
    const store = makeStore();
    store.dishes = [
      makeDish("D1001", "R001", { name: "Chicken Tikka" }),
      makeDish("D1002", "R001", { name: "Paneer Biryani" }),
    ];
    const services = makeServices(store);

    const fuzzy = await services.searchRestaurants("user-a", {
      dishName: "chikcen tikka",
    });
    expect(fuzzy.dishSearchStatus).toBe("near_matches");
    expect(fuzzy.matchingDishes).toMatchObject([
      { dishId: "D1001", matchType: "near" },
    ]);

    const missing = await services.searchRestaurants("user-a", {
      dishName: "Mushroom Korma",
    });
    expect(missing).toMatchObject({
      restaurants: [],
      matchingDishes: [],
      dishSearchStatus: "no_match",
      hasNearMatches: false,
    });
    expect(missing.suggestions.length).toBeGreaterThan(0);
    expect(missing.suggestions.every((dish) => dish.restaurantId === "R001")).toBe(true);
    expect(missing.suggestions.map((dish) => dish.name)).not.toContain("Egg Dish");
  });

  it.each([
    ["laddu", ["Gulab Jamun", "Rasmalai", "Fruit Custard"]],
    ["jalebi", ["Gulab Jamun", "Rasmalai", "Fruit Custard"]],
    ["deep pan pizza deluxe", ["Margherita Pizza", "Paneer Pizza"]],
  ])("suggests same-family safe alternatives when %s is unavailable", async (requestedName, expectedCandidates) => {
    const store = makeStore();
    store.dishes = expectedCandidates.map((name, index) => makeDish(`D20${index}`, "R001", { name }));
    const result = await makeServices(store).searchRestaurants("user-a", { dishName: requestedName });

    expect(result.dishSearchStatus).toBe("no_match");
    expect(result.hasNearMatches).toBe(false);
    expect(result.suggestions).toHaveLength(Math.min(3, expectedCandidates.length));
    expect(result.suggestions.every((dish) => expectedCandidates.includes(dish.name))).toBe(true);
    expect(result.message).toContain("same family");
  });

  it("filters same-family sweet suggestions against the stored tree-nut allergy", async () => {
    const store = makeStore();
    store.profiles.set("user-a", { city: "Bengaluru", diet: "veg", allergens: ["tree_nut"] });
    store.dishes = [
      makeDish("D2101", "R001", { name: "Kaju Katli", allergens: ["tree_nut"] }),
      makeDish("D2102", "R001", { name: "Gulab Jamun" }),
      makeDish("D2103", "R003", { name: "Rasmalai" }),
    ];

    const result = await makeServices(store).searchRestaurants("user-a", { dishName: "sweet" });

    expect(result.dishSearchStatus).toBe("no_match");
    expect(result.suggestions.map((dish) => dish.name)).toEqual(["Gulab Jamun"]);
    expect(result.suggestions.some((dish) => dish.name === "Kaju Katli" || dish.name === "Rasmalai")).toBe(false);
  });

  it("reports dessert dishes blocked by a dairy allergy and offers safe dishes from another family", async () => {
    const store = makeStore();
    store.profiles.set("user-a", { city: "Bengaluru", diet: "veg", allergens: ["dairy"] });
    store.dishes = [
      makeDish("D2401", "R001", { name: "Gulab Jamun", allergens: ["dairy", "gluten"] }),
      makeDish("D2402", "R001", { name: "Rasmalai", allergens: ["dairy"] }),
      makeDish("D2403", "R001", { name: "Fruit Custard", allergens: ["dairy"] }),
      makeDish("D2404", "R001", { name: "Masala Dosa" }),
      makeDish("D2405", "R001", { name: "Idli" }),
      makeDish("D2406", "R001", { name: "Veg Biryani" }),
    ];

    const result = await makeServices(store).searchRestaurants("user-a", { dishName: "sweet" });

    expect(result.blockedDishes).toContainEqual({ name: "Gulab Jamun", reasons: ["contains dairy"] });
    expect(result.blockedDishes.map((dish) => dish.name)).toEqual(["Gulab Jamun", "Rasmalai", "Fruit Custard"]);
    expect(result.suggestions.map((dish) => dish.name)).toEqual(["Idli", "Masala Dosa", "Veg Biryani"]);
    expect(result.message).toContain("another family");
  });

  it("keeps the three familiar dessert choices for a peanut-only profile", async () => {
    const store = makeStore();
    store.profiles.set("user-a", { city: "Bengaluru", diet: "veg", allergens: ["peanut"] });
    store.dishes = [
      makeDish("D2501", "R001", { name: "Gulab Jamun" }),
      makeDish("D2502", "R001", { name: "Rasmalai" }),
      makeDish("D2503", "R001", { name: "Fruit Custard" }),
      makeDish("D2504", "R001", { name: "Chocolate Brownie" }),
      makeDish("D2505", "R001", { name: "Peanut Chikki", allergens: ["peanut"] }),
    ];

    const result = await makeServices(store).searchRestaurants("user-a", { dishName: "sweet" });

    expect(result.suggestions.map((dish) => dish.name)).toEqual(expect.arrayContaining(["Gulab Jamun", "Rasmalai", "Fruit Custard"]));
    expect(result.suggestions.length).toBeLessThanOrEqual(8);
    expect(result.suggestions.map((dish) => dish.name)).not.toContain("Peanut Chikki");
  });

  it("returns safe Pune dessert-family options for a new vegetarian with a peanut allergy", async () => {
    const store = makeStore();
    store.profiles.set("new-pune-user", { city: "Pune", diet: "veg", allergens: ["peanut"] });
    store.restaurants.push(makeRestaurant("R005", { city: "Pune" }));
    store.dishes.push(
      makeDish("D2701", "R005", { name: "Gulab Jamun", price: 80 }),
      makeDish("D2702", "R005", { name: "Rasmalai", price: 90 }),
      makeDish("D2703", "R005", { name: "Fruit Custard", price: 70 }),
      makeDish("D2704", "R005", { name: "Peanut Chikki", allergens: ["peanut"], price: 30 }),
    );

    const result = await makeServices(store).searchRestaurants("new-pune-user", {
      dishName: "Gulab Jamun, Rasmalai, Fruit Custard, Chocolate Brownie, Peanut Chikki",
    });

    expect(result.suggestions.map((dish) => dish.name)).toEqual(expect.arrayContaining([
      "Gulab Jamun", "Rasmalai", "Fruit Custard",
    ]));
    expect(result.suggestions.map((dish) => dish.name)).not.toContain("Peanut Chikki");
    expect(result.suggestions.every((dish) => dish.restaurantId === "R005")).toBe(true);
  });

  it("maps rasagulla to the closest safe dessert sold", async () => {
    const store = makeStore();
    store.dishes = [
      makeDish("D2601", "R001", { name: "Gulab Jamun" }),
      makeDish("D2602", "R001", { name: "Rasmalai" }),
      makeDish("D2603", "R001", { name: "Jalebi" }),
    ];

    const result = await makeServices(store).searchRestaurants("user-a", { dishName: "rasagulla" });

    expect(result.suggestions[0]?.name).toBe("Rasmalai");
  });

  it.each(["sweet", "dessert", "meetha", "मीठा"])(
    "maps %s to safe dessert-family options and never returns peanut chikki for a peanut allergy",
    async (dishName) => {
      const store = makeStore();
      store.profiles.set("user-a", { city: "Bengaluru", diet: "veg", allergens: ["peanut"] });
      store.dishes = [
        makeDish("D2301", "R001", { name: "Gulab Jamun", price: 90 }),
        makeDish("D2302", "R001", { name: "Rasmalai", price: 100 }),
        makeDish("D2303", "R001", { name: "Fruit Custard", price: 95 }),
        makeDish("D2304", "R001", { name: "Chocolate Brownie", price: 100 }),
        makeDish("D2305", "R001", { name: "Peanut Chikki", price: 40, allergens: ["peanut"] }),
        makeDish("D2306", "R001", { name: "Vada Pav", price: 40 }),
        makeDish("D2307", "R001", { name: "Pani Puri", price: 40 }),
        makeDish("D2308", "R001", { name: "Sweet Corn", price: 70 }),
      ];

      const result = await makeServices(store).searchRestaurants("user-a", { dishName, maxPrice: 100 });

      expect(result.suggestions.length, JSON.stringify({ dishName, result })).toBeGreaterThan(0);
      expect(result.suggestions.every((dish) =>
        ["Gulab Jamun", "Rasmalai", "Fruit Custard", "Chocolate Brownie"].includes(dish.name) && dish.price <= 100,
      )).toBe(true);
      expect(result.suggestions.map((dish) => dish.name)).not.toContain("Peanut Chikki");
      expect(result.suggestions.map((dish) => dish.name)).not.toContain("Vada Pav");
      expect(result.suggestions.map((dish) => dish.name)).not.toContain("Pani Puri");
      expect(result.suggestions.map((dish) => dish.name)).not.toContain("Sweet Corn");
    },
  );

  it("treats the Hinglish sweet query kaju as a dish term but keeps stored tree-nut safety authoritative", async () => {
    const store = makeStore();
    store.profiles.set("user-a", { city: "Bengaluru", diet: "veg", allergens: ["tree_nut"] });
    store.dishes = [
      makeDish("D2201", "R001", { name: "Kaju Katli", allergens: ["tree_nut"] }),
      makeDish("D2202", "R001", { name: "Badam Halwa", allergens: ["tree_nut"] }),
      makeDish("D2203", "R001", { name: "Gulab Jamun" }),
    ];

    const result = await makeServices(store).searchRestaurants("user-a", { dishName: "kaju katli" });

    expect(result.dishSearchStatus).toBe("no_match");
    expect(result.suggestions.map((dish) => dish.name)).toEqual(["Gulab Jamun"]);
    expect(result.suggestions.map((dish) => dish.name)).not.toContain("Badam Halwa");
  });

  it("returns only safe dishes from an open restaurant and never returns descriptions", async () => {
    const result = await makeServices().getMenu("user-a", "R001");

    expect(result.restaurant.id).toBe("R001");
    expect(result.restaurant).not.toHaveProperty("description");
    expect(result.dishes.map((dish) => dish.id)).toEqual(["D0001"]);
  });

  it("blocks closed or out-of-city restaurants from menus and search", async () => {
    const services = makeServices();

    await expect(services.getMenu("user-a", "R003"))
      .rejects.toBeInstanceOf(RestaurantUnavailableError);
    expect((await services.searchRestaurants("user-a")).restaurants).not.toContainEqual(
      expect.objectContaining({ id: "R003" }),
    );
    await expect(services.getMenu("user-a", "R004"))
      .rejects.toBeInstanceOf(RestaurantUnavailableError);
  });

  it("sets a quantity, replaces it, and removes the cart item when quantity is zero", async () => {
    const services = makeServices();

    expect(await services.setCartQuantity("user-a", "R001", "D0001", 1))
      .toMatchObject({ total: 120, items: [{ quantity: 1 }] });
    expect(await services.setCartQuantity("user-a", "R001", "D0001", 3))
      .toMatchObject({ total: 360, items: [{ quantity: 3 }] });
    expect(await services.setCartQuantity("user-a", "R001", "D0001", 0))
      .toEqual({ restaurantId: null, items: [], total: 0 });
  });

  it("does not block on the profile budget but enforces a stated request limit", async () => {
    const store = makeStore();
    store.profiles.get("user-a")!.budget = 200;
    const services = makeServices(store);

    await expect(services.setCartQuantity("user-a", "R001", "D0001", 2))
      .resolves.toMatchObject({ total: 240 });
    await expect(services.setCartQuantity("user-a", "R001", "D0001", 3, 300))
      .rejects.toBeInstanceOf(OrderBudgetExceededError);
    await expect(services.setCartQuantity("user-a", "R001", "D0001", 3, 400))
      .resolves.toMatchObject({ total: 360 });
    await expect(services.setCartQuantity("user-a", "R001", "D0001", 0))
      .resolves.toEqual({ restaurantId: null, items: [], total: 0 });
  });

  it("rejects request budgets that cannot be stored in the database", async () => {
    await expect(
      makeServices().setCartQuantity("user-a", "R001", "D0001", 1, 2_147_483_648),
    ).rejects.toThrow("Budget limit must be a non-negative 32-bit integer.");
  });

  it("derives the restaurant from the dish id when adding without a restaurant id", async () => {
    const services = makeServices();

    await expect(services.setCartQuantity("user-a", undefined, "D0001", 1))
      .resolves.toMatchObject({
        restaurantId: "R001",
        items: [{ dishId: "D0001", quantity: 1 }],
      });
    await expect(services.setCartQuantity("user-a", undefined, "D0001", 0))
      .resolves.toEqual({ restaurantId: null, items: [], total: 0 });
  });

  it("rejects a supplied restaurant id that does not own the dish", async () => {
    const services = makeServices();

    await expect(services.setCartQuantity("user-a", "R002", "D0001", 1))
      .rejects.toMatchObject({
        name: "DishRestaurantMismatchError",
        message: "restaurantId does not match the restaurant that owns dishId.",
      });
  });

  it("blocks unsafe dishes, closed restaurants, and mixing restaurants in one cart", async () => {
    const services = makeServices();

    await expect(services.setCartQuantity("user-a", "R001", "D0002", 1))
      .rejects.toBeInstanceOf(UnsafeDishError);
    await expect(services.setCartQuantity("user-a", "R003", "D0005", 1))
      .rejects.toBeInstanceOf(RestaurantUnavailableError);
    await services.setCartQuantity("user-a", "R001", "D0001", 1);
    await expect(services.setCartQuantity("user-a", "R002", "D0004", 1))
      .rejects.toBeInstanceOf(CartRestaurantMismatchError);
  });

  it("scopes cart reads and writes to the requested user", async () => {
    const services = makeServices();

    await services.setCartQuantity("user-b", "R001", "D0001", 2);
    expect(await services.viewCart("user-a"))
      .toEqual({ restaurantId: null, items: [], total: 0 });
    expect(await services.viewCart("user-b"))
      .toMatchObject({ restaurantId: "R001", total: 240 });

    await services.setCartQuantity("user-a", "R001", "D0001", 1);
    expect(await services.viewCart("user-a"))
      .toMatchObject({ total: 120, items: [{ quantity: 1 }] });
    expect(await services.viewCart("user-b"))
      .toMatchObject({ total: 240, items: [{ quantity: 2 }] });
  });

  it("loads the stored profile for each operation and rejects unknown users", async () => {
    const services = makeServices();

    await expect(services.searchRestaurants("missing-user"))
      .rejects.toBeInstanceOf(UserProfileNotFoundError);
    await expect(services.getMenu("missing-user", "R001"))
      .rejects.toBeInstanceOf(UserProfileNotFoundError);
    await expect(services.setCartQuantity("missing-user", "R001", "D0001", 0))
      .rejects.toBeInstanceOf(UserProfileNotFoundError);
    await expect(services.viewCart("missing-user"))
      .rejects.toBeInstanceOf(UserProfileNotFoundError);
  });
});
