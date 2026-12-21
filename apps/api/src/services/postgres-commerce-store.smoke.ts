import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { Pool } from "pg";
import { createCommerceServices } from "./commerce.js";
import { PostgresCommerceStore } from "./postgres-commerce-store.js";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const temporaryUserIds = [randomUUID(), randomUUID()];

async function runSmokeTest(): Promise<void> {
  let databaseUrl: string | undefined;
  let pool: Pool | undefined;

  try {
    const envText = await readFile(resolve(repositoryRoot, ".env"), "utf8");
    databaseUrl = dotenv.parse(envText).DATABASE_URL;
    if (!databaseUrl) {
      throw new Error("DATABASE_URL is missing or empty in the root .env file.");
    }

    pool = new Pool({ connectionString: databaseUrl });
    for (const userId of temporaryUserIds) {
      await pool.query("INSERT INTO users (id) VALUES ($1)", [userId]);
      await pool.query(
        `INSERT INTO profiles (user_id, diet, allergens, city)
         VALUES ($1, 'veg', ARRAY[]::text[], 'Bengaluru')`,
        [userId],
      );
    }

    const services = createCommerceServices(new PostgresCommerceStore(pool), {
      cityCenters: { Bengaluru: { lat: 12.9716, lng: 77.5946 } },
    });

    const restaurants = await services.searchRestaurants(temporaryUserIds[0], {
      cuisine: "South Indian",
    });
    assert.ok(restaurants.some((restaurant) => restaurant.id === "R001"));

    const menu = await services.getMenu(temporaryUserIds[0], "R001");
    assert.ok(menu.dishes.some((dish) => dish.id === "D0001"));

    const firstUserCart = await services.setCartQuantity(
      temporaryUserIds[0],
      "R001",
      "D0001",
      1,
    );
    assert.equal(firstUserCart.items.length, 1);
    assert.equal(firstUserCart.items[0]?.dishId, "D0001");

    const [firstCart, secondCart] = await Promise.all([
      services.viewCart(temporaryUserIds[0]),
      services.viewCart(temporaryUserIds[1]),
    ]);
    assert.equal(firstCart.items.length, 1);
    assert.equal(secondCart.items.length, 0);

    console.log("PostgreSQL commerce smoke test passed.");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error.";
    const safeMessage = databaseUrl ? message.replaceAll(databaseUrl, "[REDACTED]") : message;
    console.error(`PostgreSQL commerce smoke test failed: ${safeMessage}`);
    process.exitCode = 1;
  } finally {
    if (pool) {
      try {
        await pool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [temporaryUserIds]);
        const remainingUsers = await pool.query<{ count: string }>(
          "SELECT count(*)::text AS count FROM users WHERE id = ANY($1::uuid[])",
          [temporaryUserIds],
        );
        if (Number(remainingUsers.rows[0]?.count) !== 0) {
          throw new Error("Temporary smoke-test users were not fully removed.");
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown error.";
        const safeMessage = databaseUrl ? message.replaceAll(databaseUrl, "[REDACTED]") : message;
        console.error(`PostgreSQL smoke-test cleanup failed: ${safeMessage}`);
        process.exitCode = 1;
      } finally {
        try {
          await pool.end();
        } catch (error) {
          const message = error instanceof Error ? error.message : "Unknown error.";
          const safeMessage = databaseUrl ? message.replaceAll(databaseUrl, "[REDACTED]") : message;
          console.error(`PostgreSQL smoke-test shutdown failed: ${safeMessage}`);
          process.exitCode = 1;
        }
      }
    }
  }
}

void runSmokeTest();
