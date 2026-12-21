import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface RestaurantSeed {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface DishSeed {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface SeedData {
  restaurants: RestaurantSeed[];
  dishes: DishSeed[];
}

const defaultDataDirectory = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../data",
);

function readRows<T extends { id: string }>(value: unknown, fileName: string): T[] {
  if (
    !Array.isArray(value) ||
    value.some(
      (row) =>
        typeof row !== "object" ||
        row === null ||
        typeof (row as { id?: unknown }).id !== "string",
    )
  ) {
    throw new Error(`${fileName} must contain an array of records with string ids.`);
  }

  const rows = value as T[];
  if (new Set(rows.map((row) => row.id)).size !== rows.length) {
    throw new Error(`${fileName} contains duplicate ids.`);
  }

  return rows;
}

export async function loadSeedData(
  dataDirectory = defaultDataDirectory,
): Promise<SeedData> {
  const [restaurantsJson, dishesJson] = await Promise.all([
    readFile(resolve(dataDirectory, "restaurants.json"), "utf8"),
    readFile(resolve(dataDirectory, "dishes.json"), "utf8"),
  ]);
  const restaurants = readRows<RestaurantSeed>(
    JSON.parse(restaurantsJson) as unknown,
    "restaurants.json",
  );
  const dishes = readRows<DishSeed>(JSON.parse(dishesJson) as unknown, "dishes.json");
  const restaurantIds = new Set(restaurants.map((restaurant) => restaurant.id));

  for (const dish of dishes) {
    if (!restaurantIds.has(dish.restaurant_id)) {
      throw new Error(`Dish ${dish.id} references an unknown restaurant.`);
    }
    if (!Array.isArray(dish.allergens) || dish.allergens.some((item) => typeof item !== "string")) {
      throw new Error(`Dish ${dish.id} has an invalid allergens field.`);
    }
  }

  return { restaurants, dishes };
}
