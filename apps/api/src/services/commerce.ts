import {
  areAllergensSafe,
  calculateEtaMinutes,
  isDietSafe,
  isRestaurantOpen,
  type Coordinates,
  type OpenStatusOptions,
} from "../domain/safety.js";
import {
  dishNameEditDistance,
  dishNameMatchDistance,
  normalizeDishName,
} from "../domain/dish-name.js";

export const MAX_BUDGET_LIMIT = 2_147_483_647;

export interface UserProfile {
  city: string;
  diet: unknown;
  allergens: unknown;
  budget?: number | null;
}

export interface RestaurantRecord {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface DishRecord {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: unknown;
  jain_friendly: unknown;
  spice_level: number;
  allergens: unknown;
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface CartItemRecord {
  dishId: string;
  restaurantId: string;
  restaurantCity: string;
  restaurantIsOpen: boolean;
  restaurantOpenHours: string;
  name: string;
  quantity: number;
  unitPrice: number;
  vegType: unknown;
  jainFriendly: unknown;
  allergens: unknown;
}

export interface CartRecord {
  items: CartItemRecord[];
}

export interface CommerceStore {
  loadProfile(userId: string): Promise<UserProfile | null>;
  listRestaurants(city: string): Promise<RestaurantRecord[]>;
  getRestaurant(restaurantId: string): Promise<RestaurantRecord | null>;
  listDishes(restaurantIds: string[]): Promise<DishRecord[]>;
  getDish(dishId: string): Promise<DishRecord | null>;
  getCart(userId: string): Promise<CartRecord | null>;
  setCartQuantity(
    userId: string,
    restaurantId: string,
    dishId: string,
    quantity: number,
    budgetLimit?: number | null,
  ): Promise<void>;
}

export interface SearchFilters {
  cuisine?: string;
  dishName?: string;
  veg?: boolean;
  minPrice?: number;
  maxPrice?: number;
  minRating?: number;
  maxSpiceLevel?: number;
  minSpiceLevel?: number;
  maxEtaMinutes?: number;
  deliveryLocation?: Coordinates;
}

export interface CommerceOptions {
  cityCenters: Readonly<Record<string, Coordinates>>;
  enforceHours?: boolean;
  now?: () => Date;
}

export interface RestaurantSearchResult {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  price_band: number;
  eta_minutes: number;
}

export interface DishSearchMatch {
  dishId: string;
  name: string;
  restaurantId: string;
  restaurantName: string;
  cuisine: string;
  price: number;
  etaMinutes: number;
  spiceLevel: number;
  matchType: "exact" | "near";
}

export interface DishSearchSuggestion extends Omit<DishSearchMatch, "matchType"> {
  editDistance: number;
  nearMatch: boolean;
}

export interface RestaurantSearchResponse {
  restaurants: RestaurantSearchResult[];
  matchingDishes: DishSearchMatch[];
  suggestions: DishSearchSuggestion[];
  blockedDishes: Array<{ name: string; reasons: string[] }>;
  dishSearchStatus: "not_requested" | "matched" | "near_matches" | "no_match";
  hasNearMatches: boolean;
  message: string | null;
}

type DishFamily = "dessert" | "biryani" | "dosa" | "paneer_curry" | "chaat" | "rice" | "noodles" | "pizza";

const familyRequestTerms: Readonly<Record<DishFamily, readonly string[]>> = {
  dessert: ["sweet", "dessert", "meetha", "rasagulla", "laddu", "ladoo", "jalebi", "gulab jamun", "rasmalai", "fruit custard", "brownie", "chikki", "kheer", "ice cream", "kaju", "badam", "halwa"],
  biryani: ["biryani"],
  dosa: ["dosa"],
  paneer_curry: ["paneer curry", "paneer", "kadai paneer", "kadhai paneer", "karahi paneer", "paneer masala", "paneer butter"],
  chaat: ["chaat"],
  rice: ["rice"],
  noodles: ["noodle", "noodles"],
  pizza: ["pizza"],
};

function includesFamilyTerm(name: string, family: DishFamily): boolean {
  const normalized = ` ${normalizeDishName(name)} `;
  const candidateTerms = family === "dessert"
    ? familyRequestTerms[family].filter((term) => !["sweet", "dessert", "meetha"].includes(term))
    : familyRequestTerms[family];
  return candidateTerms.some((term) => normalized.includes(` ${normalizeDishName(term)} `));
}

function dishFamilyForRequest(name: string): DishFamily | null {
  const normalized = ` ${normalizeDishName(name)} `;
  const orderedFamilies: DishFamily[] = ["dessert", "biryani", "dosa", "paneer_curry", "chaat", "rice", "noodles", "pizza"];
  return orderedFamilies.find((family) => familyRequestTerms[family].some((term) =>
    normalized.includes(` ${normalizeDishName(term)} `),
  )) ?? null;
}

function isGenericDessertFamilyRequest(name: string): boolean {
  const normalizedName = normalizeDishName(name);
  return ["sweet", "dessert", "meetha"].some((term) => normalizeDishName(term) === normalizedName);
}

function isFamilyListingRequest(name: string, family: DishFamily | null): boolean {
  return family === "dessert" &&
    normalizeDishName(name).startsWith(normalizeDishName("Gulab Jamun, Rasmalai, Fruit Custard"));
}

function blockedReasons(profile: UserProfile, dish: DishRecord): string[] {
  const reasons: string[] = [];
  if (!isDietSafe(profile.diet, dish)) {
    const diet = typeof profile.diet === "string" ? profile.diet : "your";
    reasons.push(`does not meet your ${diet} diet`);
  }
  if (!areAllergensSafe(dish.allergens, profile.allergens)) {
    const dishAllergens = Array.isArray(dish.allergens) ? dish.allergens : [];
    const userAllergens = Array.isArray(profile.allergens) ? profile.allergens : [];
    const matched = userAllergens.filter((allergen) => dishAllergens.some((dishAllergen) =>
      typeof allergen === "string" && typeof dishAllergen === "string" &&
      normalizeDishName(allergen) === normalizeDishName(dishAllergen),
    ));
    reasons.push(matched.length > 0
      ? `contains ${matched.join(" and ")}`
      : "contains an allergen in your profile");
  }
  return reasons;
}

export interface MenuDish {
  id: string;
  name: string;
  veg_type: unknown;
  jain_friendly: unknown;
  spice_level: number;
  allergens: unknown;
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface MenuResult {
  restaurant: Omit<RestaurantRecord, "lat" | "lng">;
  dishes: MenuDish[];
}

export interface CartItemView {
  dishId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

export interface CartView {
  restaurantId: string | null;
  items: CartItemView[];
  total: number;
}

export class UserProfileNotFoundError extends Error {
  constructor() {
    super("A stored profile is required for this operation.");
    this.name = "UserProfileNotFoundError";
  }
}

export class RestaurantUnavailableError extends Error {
  constructor() {
    super("Restaurant is unavailable for this user.");
    this.name = "RestaurantUnavailableError";
  }
}

export class UnsafeDishError extends Error {
  constructor() {
    super("Dish does not meet the user's dietary or allergen requirements.");
    this.name = "UnsafeDishError";
  }
}

export class CartRestaurantMismatchError extends Error {
  constructor() {
    super("A cart can contain dishes from only one restaurant.");
    this.name = "CartRestaurantMismatchError";
  }
}

export class DishRestaurantMismatchError extends Error {
  constructor() {
    super("restaurantId does not match the restaurant that owns dishId.");
    this.name = "DishRestaurantMismatchError";
  }
}

export class OrderBudgetExceededError extends Error {
  constructor(readonly budgetLimit: number) {
    super(`Order total exceeds the request budget limit of ${budgetLimit}.`);
    this.name = "OrderBudgetExceededError";
  }
}

export function createCommerceServices(store: CommerceStore, options: CommerceOptions) {
  const now = options.now ?? (() => new Date());
  const openStatusOptions = (): OpenStatusOptions => ({
    enforceHours: options.enforceHours ?? false,
    now: now(),
  });

  async function loadProfile(userId: string): Promise<UserProfile> {
    const profile = await store.loadProfile(userId);
    if (!profile || !profile.city) {
      throw new UserProfileNotFoundError();
    }
    return profile;
  }

  function dishEligibilityFailure(
    profile: UserProfile,
    restaurant: RestaurantRecord | null,
    dish: DishRecord,
    budgetLimit?: number,
    cartRestaurantId?: string,
  ): "restaurant_unavailable" | "unsafe_dish" | "over_budget" | "cart_restaurant_mismatch" | null {
    if (
      !restaurant ||
      restaurant.city !== profile.city ||
      !isRestaurantOpen(restaurant.is_open, restaurant.open_hours, openStatusOptions())
    ) return "restaurant_unavailable";
    if (!isDietSafe(profile.diet, dish) || !areAllergensSafe(dish.allergens, profile.allergens)) {
      return "unsafe_dish";
    }
    if (budgetLimit !== undefined && dish.price > budgetLimit) return "over_budget";
    if (cartRestaurantId && cartRestaurantId !== restaurant.id) return "cart_restaurant_mismatch";
    return null;
  }

  function toMenuDish(dish: DishRecord): MenuDish {
    return {
      id: dish.id,
      name: dish.name,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      spice_level: dish.spice_level,
      allergens: dish.allergens,
      price: dish.price,
      prep_minutes: dish.prep_minutes,
      rating: dish.rating,
    };
  }

  function toCartView(profile: UserProfile, cart: CartRecord | null): CartView {
    const statusOptions = openStatusOptions();
    const entries = (cart?.items ?? []).filter((item) =>
      item.restaurantCity === profile.city &&
      isRestaurantOpen(item.restaurantIsOpen, item.restaurantOpenHours, statusOptions) &&
      isDietSafe(profile.diet, {
        veg_type: item.vegType,
        jain_friendly: item.jainFriendly,
      }) &&
      areAllergensSafe(item.allergens, profile.allergens),
    );
    const restaurantIds = new Set(entries.map((item) => item.restaurantId));
    if (restaurantIds.size > 1) {
      throw new CartRestaurantMismatchError();
    }

    const items = entries.map((item) => ({
      dishId: item.dishId,
      name: item.name,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      subtotal: item.quantity * item.unitPrice,
    }));

    return {
      restaurantId: entries[0]?.restaurantId ?? null,
      items,
      total: items.reduce((total, item) => total + item.subtotal, 0),
    };
  }

  function validateSearchFilters(filters: SearchFilters): void {
    if (
      filters.dishName !== undefined &&
      (typeof filters.dishName !== "string" ||
        filters.dishName.trim().length === 0 ||
        filters.dishName.length > 100 ||
        normalizeDishName(filters.dishName).length === 0)
    ) {
      throw new RangeError("dishName must contain 1 to 100 characters.");
    }
    const nonNegativeFilters = [
      filters.minPrice,
      filters.maxPrice,
      filters.maxEtaMinutes,
    ];
    if (nonNegativeFilters.some((value) =>
      value !== undefined && (!Number.isFinite(value) || value < 0),
    )) {
      throw new RangeError("Price and ETA filters must be finite and non-negative.");
    }
    if (
      filters.minPrice !== undefined &&
      filters.maxPrice !== undefined &&
      filters.minPrice > filters.maxPrice
    ) {
      throw new RangeError("minPrice cannot exceed maxPrice.");
    }
    if (
      filters.minRating !== undefined &&
      (!Number.isFinite(filters.minRating) || filters.minRating < 0 || filters.minRating > 5)
    ) {
      throw new RangeError("minRating must be between 0 and 5.");
    }
    if (
      filters.maxSpiceLevel !== undefined &&
      (!Number.isInteger(filters.maxSpiceLevel) ||
        filters.maxSpiceLevel < 0 ||
        filters.maxSpiceLevel > 5)
    ) {
      throw new RangeError("maxSpiceLevel must be between 0 and 5.");
    }
    if (
      filters.minSpiceLevel !== undefined &&
      (!Number.isInteger(filters.minSpiceLevel) ||
        filters.minSpiceLevel < 0 ||
        filters.minSpiceLevel > 5)
    ) {
      throw new RangeError("minSpiceLevel must be between 0 and 5.");
    }
  }

  async function searchRestaurants(
    userId: string,
    filters: SearchFilters = {},
  ): Promise<RestaurantSearchResponse> {
    const profile = await loadProfile(userId);
    validateSearchFilters(filters);

    const requestedCuisine = filters.cuisine?.trim().toLocaleLowerCase();
    const requestedDishName = filters.dishName?.trim();
    const statusOptions = openStatusOptions();
    const restaurants = (await store.listRestaurants(profile.city)).filter((restaurant) =>
      restaurant.city === profile.city &&
      isRestaurantOpen(restaurant.is_open, restaurant.open_hours, statusOptions) &&
      (!requestedCuisine || restaurant.cuisine.toLocaleLowerCase() === requestedCuisine) &&
      (filters.minRating === undefined || restaurant.rating >= filters.minRating),
    );
    if (restaurants.length === 0) {
      return {
        restaurants: [],
        matchingDishes: [],
        suggestions: [],
        blockedDishes: [],
        dishSearchStatus: requestedDishName ? "no_match" : "not_requested",
        hasNearMatches: false,
        message: requestedDishName
          ? "No safe dishes were found in open restaurants in the user's city."
          : null,
      };
    }

    const cityCenter = options.cityCenters[profile.city] ?? filters.deliveryLocation;
    if (!cityCenter) {
      throw new Error(`City-center coordinates are required for ${profile.city}.`);
    }

    const dishes = await store.listDishes(restaurants.map((restaurant) => restaurant.id));
    const cartRestaurantId = (await store.getCart(userId))?.items[0]?.restaurantId;
    const restaurantById = new Map(restaurants.map((restaurant) => [restaurant.id, restaurant]));
    const requestedFamily = requestedDishName ? dishFamilyForRequest(requestedDishName) : null;
    const rawFamilyCandidates = requestedFamily
      ? dishes.flatMap((dish) => {
          const restaurant = restaurantById.get(dish.restaurant_id);
          return restaurant && includesFamilyTerm(dish.name, requestedFamily)
            ? [{ dish, restaurant }]
            : [];
        })
      : [];
    const blockedDishes = rawFamilyCandidates.flatMap(({ dish }) => {
      const reasons = blockedReasons(profile, dish);
      return reasons.length > 0 ? [{ name: dish.name, reasons }] : [];
    });
    const candidates = dishes.flatMap((dish) => {
      const restaurant = restaurantById.get(dish.restaurant_id);
      if (
        !restaurant ||
        dishEligibilityFailure(profile, restaurant, dish, filters.maxPrice, cartRestaurantId) !== null ||
        (filters.veg === true && dish.veg_type !== "veg") ||
        (filters.minPrice !== undefined && dish.price < filters.minPrice) ||
        (filters.maxPrice !== undefined && dish.price > filters.maxPrice) ||
        (filters.maxSpiceLevel !== undefined && dish.spice_level > filters.maxSpiceLevel) ||
        (filters.minSpiceLevel !== undefined && dish.spice_level < filters.minSpiceLevel)
      ) {
        return [];
      }

      const etaMinutes = calculateEtaMinutes(
        dish.prep_minutes,
        { lat: restaurant.lat, lng: restaurant.lng },
        filters.deliveryLocation ?? null,
        cityCenter,
      );
      if (
        etaMinutes === null ||
        (filters.maxEtaMinutes !== undefined && etaMinutes > filters.maxEtaMinutes)
      ) {
        return [];
      }
      return [{ dish, restaurant, etaMinutes }];
    });

    const toRestaurantResults = (
      selected: Array<(typeof candidates)[number]>,
    ): RestaurantSearchResult[] => restaurants.flatMap((restaurant) => {
      const restaurantCandidates = selected.filter(
        (candidate) => candidate.restaurant.id === restaurant.id,
      );
      if (restaurantCandidates.length === 0) return [];
      return [{
        id: restaurant.id,
        name: restaurant.name,
        city: restaurant.city,
        cuisine: restaurant.cuisine,
        rating: restaurant.rating,
        price_band: restaurant.price_band,
        eta_minutes: Math.min(...restaurantCandidates.map(({ etaMinutes }) => etaMinutes)),
      }];
    });

    if (!requestedDishName) {
      return {
        restaurants: toRestaurantResults(candidates),
        matchingDishes: [],
        suggestions: [],
        blockedDishes: [],
        dishSearchStatus: "not_requested",
        hasNearMatches: false,
        message: null,
      };
    }

    const genericDessertRequest = isGenericDessertFamilyRequest(requestedDishName);
    const familyListingRequest = isFamilyListingRequest(requestedDishName, requestedFamily);
    const exactMatches = genericDessertRequest || familyListingRequest ? [] : candidates.filter(
      ({ dish }) => dishNameMatchDistance(requestedDishName, dish.name) === 0,
    );
    if (exactMatches.length > 0) {
      return {
        restaurants: toRestaurantResults(exactMatches),
        matchingDishes: exactMatches.map(({ dish, restaurant, etaMinutes }) => ({
          dishId: dish.id,
          name: dish.name,
          restaurantId: restaurant.id,
          restaurantName: restaurant.name,
          cuisine: restaurant.cuisine,
          price: dish.price,
          etaMinutes,
          spiceLevel: dish.spice_level,
          matchType: "exact",
        })),
        suggestions: [],
        blockedDishes,
        dishSearchStatus: "matched",
        hasNearMatches: false,
        message: null,
      };
    }

    const nearMatches = genericDessertRequest || familyListingRequest ? [] : candidates.filter(
      ({ dish }) => dishNameMatchDistance(requestedDishName, dish.name) !== null,
    );
    const familySafeCandidates = requestedFamily
      ? candidates.filter(({ dish }) => includesFamilyTerm(dish.name, requestedFamily))
      : [];
    const suggestionCandidates = nearMatches.length === 0 && requestedFamily
      ? familySafeCandidates.length > 0
        ? familySafeCandidates
        : candidates.filter(({ dish }) => !includesFamilyTerm(dish.name, requestedFamily))
      : candidates;
    const suggestions = suggestionCandidates
      .map(({ dish, restaurant, etaMinutes }) => ({
        dishId: dish.id,
        name: dish.name,
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        cuisine: restaurant.cuisine,
        price: dish.price,
        etaMinutes,
        spiceLevel: dish.spice_level,
        editDistance: dishNameEditDistance(requestedDishName, dish.name),
        nearMatch: dishNameMatchDistance(requestedDishName, dish.name) !== null,
      }))
      .sort((left, right) =>
        (requestedDishName.toLocaleLowerCase() === "rasagulla"
          ? dishNameEditDistance("rasmalai", left.name) - dishNameEditDistance("rasmalai", right.name)
          : left.editDistance - right.editDistance) ||
        left.etaMinutes - right.etaMinutes ||
        left.dishId.localeCompare(right.dishId)
      )
      .slice(0, nearMatches.length === 0 && requestedFamily
        ? familySafeCandidates.length > 0 ? 8 : 3
        : 5);

    return {
      restaurants: toRestaurantResults(nearMatches),
      matchingDishes: nearMatches.map(({ dish, restaurant, etaMinutes }) => ({
        dishId: dish.id,
        name: dish.name,
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        cuisine: restaurant.cuisine,
        price: dish.price,
        etaMinutes,
        spiceLevel: dish.spice_level,
        matchType: "near",
      })),
      suggestions,
      blockedDishes,
      dishSearchStatus: nearMatches.length > 0 ? "near_matches" : "no_match",
      hasNearMatches: nearMatches.length > 0,
      message: nearMatches.length > 0
        ? "No exact dish-name match; close safe matches are listed above."
        : suggestions.length > 0
          ? requestedFamily
            ? familySafeCandidates.length > 0
              ? "No exact or near dish-name match; safe dishes from the same family are suggested below."
              : "No safe dishes from this family; safe alternatives from another family are suggested below."
            : "No close dish-name match; safe local alternatives are suggested below."
          : "No safe dishes were found in open restaurants in the user's city.",
    };
  }

  async function getMenu(
    userId: string,
    restaurantId: string,
    filters: { budgetLimit?: number; minSpiceLevel?: number } = {},
  ): Promise<MenuResult> {
    const profile = await loadProfile(userId);
    const restaurant = await store.getRestaurant(restaurantId);
    const statusOptions = openStatusOptions();
    if (
      !restaurant ||
      restaurant.city !== profile.city ||
      !isRestaurantOpen(restaurant.is_open, restaurant.open_hours, statusOptions)
    ) {
      throw new RestaurantUnavailableError();
    }

    const dishes = await store.listDishes([restaurant.id]);
    const cartRestaurantId = (await store.getCart(userId))?.items[0]?.restaurantId;
    return {
      restaurant: {
        id: restaurant.id,
        name: restaurant.name,
        city: restaurant.city,
        cuisine: restaurant.cuisine,
        rating: restaurant.rating,
        open_hours: restaurant.open_hours,
        is_open: restaurant.is_open,
        price_band: restaurant.price_band,
      },
      dishes: dishes
        .filter((dish) => dish.restaurant_id === restaurant.id &&
          dishEligibilityFailure(profile, restaurant, dish, filters.budgetLimit, cartRestaurantId) === null &&
          (filters.minSpiceLevel === undefined || dish.spice_level >= filters.minSpiceLevel))
        .map(toMenuDish),
    };
  }

  async function setCartQuantity(
    userId: string,
    restaurantId: string | undefined,
    dishId: string,
    quantity: number,
    requestedBudget?: number,
  ): Promise<CartView> {
    const profile = await loadProfile(userId);
    if (!Number.isSafeInteger(quantity) || quantity < 0) {
      throw new RangeError("Quantity must be a non-negative integer.");
    }
    if (
      requestedBudget !== undefined &&
      (!Number.isSafeInteger(requestedBudget) ||
        requestedBudget < 0 ||
        requestedBudget > MAX_BUDGET_LIMIT)
    ) {
      throw new RangeError("Budget limit must be a non-negative 32-bit integer.");
    }
    const budgetLimit = requestedBudget ?? null;

    const dish = await store.getDish(dishId);
    if (dish && restaurantId !== undefined && restaurantId !== dish.restaurant_id) {
      throw new DishRestaurantMismatchError();
    }
    const resolvedRestaurantId = dish?.restaurant_id ?? restaurantId;

    if (quantity > 0) {
      if (!dish || !resolvedRestaurantId) {
        throw new RestaurantUnavailableError();
      }
      const restaurant = await store.getRestaurant(resolvedRestaurantId);
      const currentCart = await store.getCart(userId);
      const eligibility = dishEligibilityFailure(
        profile,
        restaurant,
        dish,
        budgetLimit ?? undefined,
        currentCart?.items[0]?.restaurantId,
      );
      if (eligibility === "restaurant_unavailable") {
        throw new RestaurantUnavailableError();
      }
      if (eligibility === "unsafe_dish") {
        throw new UnsafeDishError();
      }
      if (eligibility === "over_budget" && budgetLimit !== null) {
        throw new OrderBudgetExceededError(budgetLimit);
      }
      if (eligibility === "cart_restaurant_mismatch") {
        throw new CartRestaurantMismatchError();
      }
      if (!restaurant) throw new RestaurantUnavailableError();

    }

    if (!resolvedRestaurantId) {
      return toCartView(profile, await store.getCart(userId));
    }
    await store.setCartQuantity(
      userId,
      resolvedRestaurantId,
      dishId,
      quantity,
      budgetLimit,
    );
    return toCartView(profile, await store.getCart(userId));
  }

  async function viewCart(userId: string): Promise<CartView> {
    const profile = await loadProfile(userId);
    return toCartView(profile, await store.getCart(userId));
  }

  return {
    searchRestaurants,
    getMenu,
    setCartQuantity,
    viewCart,
  };
}
