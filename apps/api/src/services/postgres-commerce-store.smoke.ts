import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { Pool } from "pg";
import { createCommerceServices } from "./commerce.js";
import { PostgresCommerceStore } from "./postgres-commerce-store.js";
import { PostgresOrderStore } from "./postgres-order-store.js";
import { createOrderServices, OrderConfirmationUsedError } from "./orders.js";
import { createAuthService, UnauthorizedTokenError } from "./auth.js";
import { PostgresAuthStore } from "./postgres-auth-store.js";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const temporaryUserIds = [randomUUID(), randomUUID()];
const cleanupUserIds: string[] = [...temporaryUserIds];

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

    let authTime = new Date(Date.now() + 10_000);
    const auth = createAuthService(new PostgresAuthStore(pool), {
      passwordCost: 4,
      tokenTtlMs: 60_000,
      now: () => new Date(authTime),
    });
    const signupEmail = `smoke-${randomUUID()}@example.test`;
    const signup = await auth.signup({
      email: signupEmail,
      password: "correct-horse-42",
      profile: {
        city: "Bengaluru",
        diet: "veg",
        allergens: [],
        budget: 500,
      },
    });
    const signupUserResult = await pool.query<{ id: string }>(
      "SELECT id FROM users WHERE email = $1",
      [signupEmail],
    );
    const signupUserId = signupUserResult.rows[0]!.id;
    cleanupUserIds.push(signupUserId);
    const login = await auth.login({
      email: signupEmail,
      password: "correct-horse-42",
    });
    assert.equal(await auth.getUserIdFromBearerToken(`Bearer ${signup.token}`), signupUserId);
    assert.equal(await auth.getUserIdFromBearerToken(`Bearer ${login.token}`), signupUserId);
    assert.equal((await auth.getProfile(signupUserId)).address, null);

    const evalA = await auth.createEvalToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 400,
    });
    const evalB = await auth.createEvalToken({
      diet: "jain",
      allergens: ["peanut"],
      city: "Pune",
      budget: 600,
    });
    const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
    const evalUserA = (await pool.query<{ user_id: string }>(
      "SELECT user_id FROM tokens WHERE token_hash = $1",
      [hashToken(evalA.token)],
    )).rows[0]!.user_id;
    const evalUserB = (await pool.query<{ user_id: string }>(
      "SELECT user_id FROM tokens WHERE token_hash = $1",
      [hashToken(evalB.token)],
    )).rows[0]!.user_id;
    cleanupUserIds.push(evalUserA, evalUserB);
    assert.equal(await auth.getUserIdFromBearerToken(`Bearer ${evalA.token}`), evalUserA);
    assert.equal(await auth.getUserIdFromBearerToken(`Bearer ${evalB.token}`), evalUserB);
    await auth.updateProfile(evalUserA, { budget: 900 });
    assert.equal((await auth.getProfile(evalUserA)).budget, 900);
    assert.deepEqual(await auth.getProfile(evalUserB), {
      address: null,
      city: "Pune",
      diet: "jain",
      allergens: ["peanut"],
      budget: 600,
    });

    const expiringToken = await auth.createEvalToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 300,
    });
    const expiringUserId = (await pool.query<{ user_id: string }>(
      "SELECT user_id FROM tokens WHERE token_hash = $1",
      [hashToken(expiringToken.token)],
    )).rows[0]!.user_id;
    cleanupUserIds.push(expiringUserId);
    authTime = new Date(authTime.getTime() + 60_000);
    await assert.rejects(
      auth.getUserIdFromBearerToken(`Bearer ${expiringToken.token}`),
      UnauthorizedTokenError,
    );

    const services = createCommerceServices(new PostgresCommerceStore(pool), {
      cityCenters: { Bengaluru: { lat: 12.9716, lng: 77.5946 } },
    });
    const orderServices = createOrderServices(new PostgresOrderStore(pool), {
      cityCenters: { Bengaluru: { lat: 12.9716, lng: 77.5946 } },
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
    assert.ok(restaurants.restaurants.some((restaurant) => restaurant.id === "R001"));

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

    console.log("PostgreSQL auth and order smoke tests passed.");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error.";
    const safeMessage = databaseUrl ? message.replaceAll(databaseUrl, "[REDACTED]") : message;
    console.error(`PostgreSQL commerce smoke test failed: ${safeMessage}`);
    process.exitCode = 1;
  } finally {
    if (pool) {
      try {
        await pool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [cleanupUserIds]);
        const remainingUsers = await pool.query<{ count: string }>(
          "SELECT count(*)::text AS count FROM users WHERE id = ANY($1::uuid[])",
          [cleanupUserIds],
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
