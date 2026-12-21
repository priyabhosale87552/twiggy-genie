import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { Pool } from "pg";
import { createCommerceServices } from "./commerce.js";
import { PostgresCommerceStore } from "./postgres-commerce-store.js";
import { PostgresOrderStore } from "./postgres-order-store.js";
import { createOrderServices, OrderConfirmationUsedError } from "./orders.js";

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
    const schema = await readFile(new URL("../db/schema.sql", import.meta.url), "utf8");
    await pool.query(schema);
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
    const orderServices = createOrderServices(new PostgresOrderStore(pool), {
      statusTiming: {
        acceptedAfterMs: 60_000,
        preparingAfterMs: 120_000,
        outForDeliveryAfterMs: 180_000,
        deliveredAfterMs: 240_000,
      },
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

    const preview = await orderServices.previewOrder(temporaryUserIds[0]);
    const attempts = await Promise.allSettled([
      orderServices.placeOrder(temporaryUserIds[0], preview.confirmationId),
      orderServices.placeOrder(temporaryUserIds[0], preview.confirmationId),
    ]);
    const successfulAttempts = attempts.filter(
      (attempt): attempt is PromiseFulfilledResult<Awaited<ReturnType<typeof orderServices.placeOrder>>> =>
        attempt.status === "fulfilled",
    );
    const failedAttempts = attempts.filter(
      (attempt): attempt is PromiseRejectedResult => attempt.status === "rejected",
    );
    assert.equal(successfulAttempts.length, 1);
    assert.equal(failedAttempts.length, 1);
    assert.ok(failedAttempts[0]?.reason instanceof OrderConfirmationUsedError);

    const orderId = successfulAttempts[0]!.value.id;
    assert.equal((await orderServices.trackOrder(temporaryUserIds[0], orderId)).status, "PLACED");
    assert.equal((await orderServices.cancelOrder(temporaryUserIds[0], orderId)).status, "CANCELLED");
    assert.equal((await orderServices.trackOrder(temporaryUserIds[0], orderId)).status, "CANCELLED");
    assert.equal((await services.viewCart(temporaryUserIds[0])).items.length, 0);

    console.log("PostgreSQL order concurrency smoke test passed.");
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
