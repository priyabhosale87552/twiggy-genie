import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { Pool, type PoolClient } from "pg";
import { loadSeedData, type DishSeed, type RestaurantSeed } from "./seed-data.js";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const batchSize = 500;

async function upsertRows(
  client: PoolClient,
  table: "restaurants" | "dishes",
  columns: string[],
  updateColumns: string[],
  rows: unknown[][],
): Promise<void> {
  for (let offset = 0; offset < rows.length; offset += batchSize) {
    const batch = rows.slice(offset, offset + batchSize);
    const placeholders = batch.map((row, rowIndex) => {
      const start = rowIndex * columns.length;
      return `(${row.map((_, columnIndex) => `$${start + columnIndex + 1}`).join(", ")})`;
    });
    const updates = updateColumns.map((column) => `${column} = EXCLUDED.${column}`);
    const sql = `
      INSERT INTO ${table} (${columns.join(", ")})
      VALUES ${placeholders.join(", ")}
      ON CONFLICT (id) DO UPDATE SET ${updates.join(", ")}
    `;

    await client.query(sql, batch.flat());
  }
}

function restaurantValues(restaurant: RestaurantSeed): unknown[] {
  return [
    restaurant.id,
    restaurant.name,
    restaurant.city,
    restaurant.cuisine,
    restaurant.description,
    restaurant.lat,
    restaurant.lng,
    restaurant.rating,
    restaurant.open_hours,
    restaurant.is_open,
    restaurant.price_band,
  ];
}

function dishValues(dish: DishSeed): unknown[] {
  return [
    dish.id,
    dish.restaurant_id,
    dish.name,
    dish.veg_type,
    dish.jain_friendly,
    dish.spice_level,
    dish.allergens,
    dish.price,
    dish.prep_minutes,
    dish.rating,
  ];
}

async function main(): Promise<void> {
  let databaseUrl: string | undefined;

  try {
    const envText = await readFile(resolve(repositoryRoot, ".env"), "utf8");
    databaseUrl = dotenv.parse(envText).DATABASE_URL;
    if (!databaseUrl) {
      throw new Error("DATABASE_URL is missing or empty in the root .env file.");
    }

    const schema = await readFile(new URL("./schema.sql", import.meta.url), "utf8");
    const { restaurants, dishes } = await loadSeedData();
    const pool = new Pool({ connectionString: databaseUrl });

    try {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(schema);
        await upsertRows(
          client,
          "restaurants",
          ["id", "name", "city", "cuisine", "description", "lat", "lng", "rating", "open_hours", "is_open", "price_band"],
          ["name", "city", "cuisine", "description", "lat", "lng", "rating", "open_hours", "is_open", "price_band"],
          restaurants.map(restaurantValues),
        );
        await upsertRows(
          client,
          "dishes",
          ["id", "restaurant_id", "name", "veg_type", "jain_friendly", "spice_level", "allergens", "price", "prep_minutes", "rating"],
          ["restaurant_id", "name", "veg_type", "jain_friendly", "spice_level", "allergens", "price", "prep_minutes", "rating"],
          dishes.map(dishValues),
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    } finally {
      await pool.end();
    }

    console.log(`Seeded ${restaurants.length} restaurants and ${dishes.length} dishes.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error.";
    const safeMessage = databaseUrl ? message.replaceAll(databaseUrl, "[REDACTED]") : message;
    console.error(`Database seed failed: ${safeMessage}`);
    process.exitCode = 1;
  }
}

void main();
