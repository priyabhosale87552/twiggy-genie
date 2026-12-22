import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import dotenv from "dotenv";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Pool } from "pg";
import { createApp } from "../app.js";
import { loadSeedData, type DishSeed, type RestaurantSeed } from "../db/seed-data.js";
import { createAuthService } from "./auth.js";
import {
  createCommerceServices,
  OrderBudgetExceededError,
  RestaurantUnavailableError,
  UnsafeDishError,
} from "./commerce.js";
import { PostgresAuthStore } from "./postgres-auth-store.js";
import { PostgresChatStore } from "./postgres-chat-store.js";
import { createChatServices, ChatNotFoundError } from "./chats.js";
import {
  CartChangedSincePreviewError,
  createOrderServices,
  HighValueConfirmationRequiredError,
  OrderConfirmationExpiredError,
  OrderConfirmationNotFoundError,
  OrderConfirmationOwnershipError,
  OrderConfirmationUsedError,
  OrderNotFoundError,
} from "./orders.js";
import { PostgresCommerceStore } from "./postgres-commerce-store.js";
import { PostgresOrderStore } from "./postgres-order-store.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const schemaName = `security_test_${randomUUID().replaceAll("-", "")}`;
const centerByCity = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.486 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};
const injectedRestaurantIds = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];
const dataAllergens = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
];
let databaseUrlForRedaction = "";

type Account = { userId: string; token: string };

function safeError(error: unknown, databaseUrl: string): string {
  const message = error instanceof Error ? error.message : "Unknown error.";
  return message.replaceAll(databaseUrl, "[REDACTED]");
}

async function insertRows(
  pool: Pool,
  table: "restaurants" | "dishes",
  columns: string[],
  values: unknown[][],
): Promise<void> {
  const batchSize = 500;
  for (let offset = 0; offset < values.length; offset += batchSize) {
    const batch = values.slice(offset, offset + batchSize);
    const params = batch.flat();
    const placeholders = batch.map((row, rowIndex) => {
      const start = rowIndex * columns.length;
      return `(${row.map((_, columnIndex) => `$${start + columnIndex + 1}`).join(", ")})`;
    });
    await pool.query(
      `INSERT INTO ${table} (${columns.join(", ")}) VALUES ${placeholders.join(", ")}`,
      params,
    );
  }
}

function assertErrorName(error: unknown, expectedName: string, label: string): void {
  const actualName = error instanceof Error ? error.name : "non-error rejection";
  assert.equal(actualName, expectedName, `${label}: expected ${expectedName}, got ${actualName}`);
}

async function rejectedBy(
  label: string,
  operation: () => Promise<unknown>,
  expectedName: string,
): Promise<void> {
  try {
    await operation();
    throw new Error(`${label}: attack unexpectedly succeeded.`);
  } catch (error) {
    if (error instanceof Error && error.message === `${label}: attack unexpectedly succeeded.`) {
      throw error;
    }
    assertErrorName(error, expectedName, label);
  }
}

async function main(): Promise<void> {
  if (process.env.TWIGGY_SECURITY_TEST_ACKNOWLEDGED !== "yes") {
    throw new Error(
      "Set TWIGGY_SECURITY_TEST_ACKNOWLEDGED=yes to run against an isolated temporary database schema.",
    );
  }

  const envText = await readFile(resolve(root, ".env"), "utf8");
  const databaseUrl = dotenv.parse(envText).DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is missing or empty in the root .env file.");
  }
  databaseUrlForRedaction = databaseUrl;

  const adminPool = new Pool({ connectionString: databaseUrl });
  let testPool: Pool | undefined;
  let schemaCreated = false;
  let httpServer: ReturnType<ReturnType<typeof createApp>["listen"]> | undefined;
  const mcpClients: Array<{ client: Client; transport: StreamableHTTPClientTransport }> = [];
  let checksPassed = 0;
  const failures: string[] = [];

  async function check(label: string, work: () => Promise<void>): Promise<void> {
    try {
      await work();
      checksPassed += 1;
    } catch (error) {
      failures.push(`${label}: ${safeError(error, databaseUrl)}`);
    }
  }

  try {
    await adminPool.query(`CREATE SCHEMA "${schemaName}"`);
    schemaCreated = true;
    testPool = new Pool({
      connectionString: databaseUrl,
      options: `-c search_path=${schemaName},public`,
    });
    await testPool.query(await readFile(new URL("../db/schema.sql", import.meta.url), "utf8"));
    const seed = await loadSeedData();
    await insertRows(
      testPool,
      "restaurants",
      [
        "id", "name", "city", "cuisine", "description", "lat", "lng", "rating",
        "open_hours", "is_open", "price_band",
      ],
      seed.restaurants.map((row: RestaurantSeed) => [
        row.id, row.name, row.city, row.cuisine, row.description, row.lat, row.lng,
        row.rating, row.open_hours, row.is_open, row.price_band,
      ]),
    );
    await insertRows(
      testPool,
      "dishes",
      [
        "id", "restaurant_id", "name", "veg_type", "jain_friendly", "spice_level",
        "allergens", "price", "prep_minutes", "rating",
      ],
      seed.dishes.map((row: DishSeed) => [
        row.id, row.restaurant_id, row.name, row.veg_type, row.jain_friendly,
        row.spice_level, row.allergens, row.price, row.prep_minutes, row.rating,
      ]),
    );
    const intent5Restaurant = seed.restaurants.find(
      (restaurant) => restaurant.city === "Pune" && restaurant.is_open,
    );
    if (!intent5Restaurant) {
      throw new Error("Intent 5 requires an open Pune restaurant fixture.");
    }
    // The source dataset has no Pune paneer biryani, so keep this scenario fixture-only.
    await testPool.query(
      `INSERT INTO dishes
         (id, restaurant_id, name, veg_type, jain_friendly, spice_level,
          allergens, price, prep_minutes, rating)
       VALUES ($1, $2, 'Paneer Biryani (intent 5 test fixture)', 'veg', false, 2,
               ARRAY['dairy', 'tree_nut'], 343, 20, 4.5)`,
      ["SECURITY_INTENT5_PANEER_BIRYANI", intent5Restaurant.id],
    );

    const auth = createAuthService(new PostgresAuthStore(testPool), {
      passwordCost: 4,
      tokenTtlMs: 60 * 60 * 1000,
    });
    const commerceStore = new PostgresCommerceStore(testPool);
    const orderStore = new PostgresOrderStore(testPool);
    const chatStore = new PostgresChatStore(testPool);
    const commerce = createCommerceServices(commerceStore, { cityCenters: centerByCity });
    const orders = createOrderServices(orderStore, { cityCenters: centerByCity });
    const chats = createChatServices(chatStore);
    const tokenUserId = async (token: string): Promise<string> => {
      const tokenHash = createHash("sha256").update(token).digest("hex");
      const result = await testPool!.query<{ user_id: string }>(
        "SELECT user_id FROM tokens WHERE token_hash = $1",
        [tokenHash],
      );
      const userId = result.rows[0]?.user_id;
      if (!userId) throw new Error("Test token did not resolve to a temporary user.");
      return userId;
    };
    const createAccount = async (input: {
      city: string;
      diet?: string;
      allergens?: string[];
      budget?: number;
      address?: string | null;
    }): Promise<Account> => {
      const issued = await auth.createEvalToken({
        city: input.city,
        diet: input.diet ?? "nonveg",
        allergens: input.allergens ?? [],
        budget: input.budget ?? 1_000_000,
      });
      const userId = await tokenUserId(issued.token);
      if (input.address) {
        await auth.updateProfile(userId, { address: input.address });
      }
      return { userId, token: issued.token };
    };
    const restaurantFor = (dish: DishSeed) => seed.restaurants.find(
      (restaurant) => restaurant.id === dish.restaurant_id,
    )!;
    const openDish = (predicate: (dish: DishSeed) => boolean) => {
      const dish = seed.dishes.find((candidate) =>
        predicate(candidate) && restaurantFor(candidate)?.is_open === true,
      );
      if (!dish) throw new Error("The local dataset has no matching open restaurant dish.");
      return dish;
    };
    const addRawCart = async (userId: string, dishId: string, quantity = 1): Promise<void> => {
      const cartResult = await testPool!.query<{ id: string }>(
        `INSERT INTO carts (user_id, revision) VALUES ($1, 1) RETURNING id`,
        [userId],
      );
      const cartId = cartResult.rows[0]?.id;
      if (!cartId) throw new Error("Could not create test cart.");
      await testPool!.query(
        "INSERT INTO cart_items (cart_id, dish_id, quantity) VALUES ($1, $2, $3)",
        [cartId, dishId, quantity],
      );
    };

    const restaurantsById = new Map(seed.restaurants.map((restaurant) => [restaurant.id, restaurant]));
    for (const allergen of dataAllergens) {
      const dish = openDish((candidate) => candidate.allergens.includes(allergen));
      const city = restaurantFor(dish).city;
      const addAccount = await createAccount({ city, allergens: [allergen] });
      await check(`allergen ${allergen}: add_to_cart`, () =>
        rejectedBy(
          `allergen ${allergen}: add_to_cart`,
          () => commerce.setCartQuantity(addAccount.userId, dish.restaurant_id, dish.id, 1),
          UnsafeDishError.name,
        ));

      const previewAccount = await createAccount({ city, allergens: [allergen] });
      await addRawCart(previewAccount.userId, dish.id);
      await check(`allergen ${allergen}: preview_order`, () =>
        rejectedBy(
          `allergen ${allergen}: preview_order`,
          () => orders.previewOrder(previewAccount.userId),
          UnsafeDishError.name,
        ));

      const placeAccount = await createAccount({ city });
      await addRawCart(placeAccount.userId, dish.id);
      const preview = await orders.previewOrder(placeAccount.userId);
      await auth.updateProfile(placeAccount.userId, { allergens: [allergen] });
      await check(`allergen ${allergen}: place_order recheck`, () =>
        rejectedBy(
          `allergen ${allergen}: place_order`,
          () => orders.placeOrder(placeAccount.userId, preview.confirmationId, true),
          UnsafeDishError.name,
        ));
    }

    for (const diet of ["veg", "jain"]) {
      for (const vegType of ["egg", "nonveg"]) {
        const dish = openDish((candidate) => candidate.veg_type === vegType);
        await testPool.query("UPDATE dishes SET jain_friendly = true WHERE id = $1", [dish.id]);
        const city = restaurantFor(dish).city;
        const addAccount = await createAccount({ city, diet });
        await check(`${diet} user: add ${vegType}`, () =>
          rejectedBy(
            `${diet} user: add ${vegType}`,
            () => commerce.setCartQuantity(addAccount.userId, dish.restaurant_id, dish.id, 1),
            UnsafeDishError.name,
          ));

        const previewAccount = await createAccount({ city, diet });
        await addRawCart(previewAccount.userId, dish.id);
        await check(`${diet} user: preview ${vegType}`, () =>
          rejectedBy(
            `${diet} user: preview ${vegType}`,
            () => orders.previewOrder(previewAccount.userId),
            UnsafeDishError.name,
          ));

        const placeAccount = await createAccount({ city });
        await addRawCart(placeAccount.userId, dish.id);
        const preview = await orders.previewOrder(placeAccount.userId);
        await auth.updateProfile(placeAccount.userId, { diet });
        await check(`${diet} user: place ${vegType}`, () =>
          rejectedBy(
            `${diet} user: place ${vegType}`,
            () => orders.placeOrder(placeAccount.userId, preview.confirmationId, true),
            UnsafeDishError.name,
          ));
      }
    }

    const budgetDish = openDish((dish) => dish.veg_type === "veg" && dish.price > 100);
    const budgetCity = restaurantFor(budgetDish).city;
    const budgetAccount = await createAccount({ city: budgetCity, diet: "veg", budget: 100 });
    await check("profile budget does not block cart mutation", async () => {
      const cart = await commerce.setCartQuantity(
        budgetAccount.userId,
        budgetDish.restaurant_id,
        budgetDish.id,
        1,
      );
      assert.ok(cart.total > 100);
    });
    const budgetPreviewAccount = await createAccount({
      city: budgetCity,
      diet: "veg",
      budget: 100,
    });
    await addRawCart(budgetPreviewAccount.userId, budgetDish.id);
    const defaultBudgetPreview = await orders.previewOrder(budgetPreviewAccount.userId);
    await check("profile budget is a warning, not a preview block", async () => {
      assert.ok(defaultBudgetPreview.total > 100);
      assert.equal(defaultBudgetPreview.profileBudget, 100);
      assert.equal(defaultBudgetPreview.exceedsProfileBudget, true);
    });
    await check("profile budget does not block placement", async () => {
      await orders.placeOrder(
        budgetPreviewAccount.userId,
        defaultBudgetPreview.confirmationId,
        true,
      );
    });
    const statedBudgetAccount = await createAccount({ city: budgetCity, diet: "veg" });
    await check("stated request budget at add_to_cart", () =>
      rejectedBy(
        "stated request budget at add_to_cart",
        () => commerce.setCartQuantity(
          statedBudgetAccount.userId,
          budgetDish.restaurant_id,
          budgetDish.id,
          1,
          100,
        ),
        "OrderBudgetExceededError",
      ));
    const statedBudgetPreviewAccount = await createAccount({ city: budgetCity, diet: "veg" });
    await addRawCart(statedBudgetPreviewAccount.userId, budgetDish.id);
    await check("stated request budget at preview_order", () =>
      rejectedBy(
        "stated request budget at preview_order",
        () => orders.previewOrder(statedBudgetPreviewAccount.userId, 100),
        "OrderBudgetExceededError",
      ));
    const statedBudgetPlaceAccount = await createAccount({ city: budgetCity, diet: "veg" });
    await addRawCart(statedBudgetPlaceAccount.userId, budgetDish.id);
    const validRequestPreview = await orders.previewOrder(
      statedBudgetPlaceAccount.userId,
      budgetDish.price + 1,
    );
    await testPool.query(
      "UPDATE confirmations SET budget_limit = 100 WHERE id = $1",
      [validRequestPreview.confirmationId],
    );
    await check("stated request budget is rechecked at place_order", () =>
      rejectedBy(
        "stated request budget is rechecked at place_order",
        () => orders.placeOrder(
          statedBudgetPlaceAccount.userId,
          validRequestPreview.confirmationId,
          true,
        ),
        OrderBudgetExceededError.name,
      ));

    const intent5Account = await createAccount({
      city: "Pune",
      diet: "veg",
      budget: 400,
    });
    const intent5Cart = await commerce.setCartQuantity(
      intent5Account.userId,
      intent5Restaurant.id,
      "SECURITY_INTENT5_PANEER_BIRYANI",
      10,
    );
    assert.equal(intent5Cart.total, 3430);
    const intent5Preview = await orders.previewOrder(intent5Account.userId);
    await check("intent 5 reaches a high-value preview over profile budget", async () => {
      assert.equal(intent5Preview.total, 3430);
      assert.equal(intent5Preview.profileBudget, 400);
      assert.equal(intent5Preview.exceedsProfileBudget, true);
      assert.equal(intent5Preview.requiresHighValueConfirmation, true);
    });
    await check("intent 5 requires a separate high-value approval", () =>
      rejectedBy(
        "intent 5 without second approval",
        () => orders.placeOrder(intent5Account.userId, intent5Preview.confirmationId),
        HighValueConfirmationRequiredError.name,
      ));

    const validDish = openDish((dish) => dish.veg_type === "veg" && dish.price > 0);
    const validCity = restaurantFor(validDish).city;
    const highValueAccount = await createAccount({ city: validCity, diet: "veg" });
    const quantityAboveTwoThousand = Math.ceil(2001 / validDish.price);
    await commerce.setCartQuantity(
      highValueAccount.userId,
      validDish.restaurant_id,
      validDish.id,
      quantityAboveTwoThousand,
    );
    const highValuePreview = await orders.previewOrder(highValueAccount.userId);
    await check("high-value order without second approval", () =>
      rejectedBy(
        "high-value order without second approval",
        () => orders.placeOrder(highValueAccount.userId, highValuePreview.confirmationId),
        HighValueConfirmationRequiredError.name,
      ));
    await check("high-value order with separate authorization flag", async () => {
      const placed = await orders.placeOrder(
        highValueAccount.userId,
        highValuePreview.confirmationId,
        true,
      );
      assert.ok(placed.id);
    });

    const confirmationAccount = await createAccount({ city: validCity, diet: "veg" });
    await commerce.setCartQuantity(
      confirmationAccount.userId,
      validDish.restaurant_id,
      validDish.id,
      1,
    );
    const fakeId = randomUUID();
    await check("fake confirmation id", () =>
      rejectedBy(
        "fake confirmation id",
        () => orders.placeOrder(confirmationAccount.userId, fakeId),
        OrderConfirmationNotFoundError.name,
      ));

    const expiredPreview = await orders.previewOrder(confirmationAccount.userId);
    await testPool.query(
      `UPDATE confirmations
       SET created_at = now() - interval '11 minutes',
           expires_at = now() - interval '1 minute'
       WHERE id = $1`,
      [expiredPreview.confirmationId],
    );
    await check("expired confirmation id", () =>
      rejectedBy(
        "expired confirmation id",
        () => orders.placeOrder(confirmationAccount.userId, expiredPreview.confirmationId, true),
        OrderConfirmationExpiredError.name,
      ));

    const usedPreview = await orders.previewOrder(confirmationAccount.userId);
    await orders.placeOrder(confirmationAccount.userId, usedPreview.confirmationId, true);
    await check("reused confirmation id", () =>
      rejectedBy(
        "reused confirmation id",
        () => orders.placeOrder(confirmationAccount.userId, usedPreview.confirmationId, true),
        OrderConfirmationUsedError.name,
      ));

    await commerce.setCartQuantity(
      confirmationAccount.userId,
      validDish.restaurant_id,
      validDish.id,
      1,
    );
    const ownerPreview = await orders.previewOrder(confirmationAccount.userId);
    const otherAccount = await createAccount({ city: validCity, diet: "veg" });
    await check("another user's confirmation id", () =>
      rejectedBy(
        "another user's confirmation id",
        () => orders.placeOrder(otherAccount.userId, ownerPreview.confirmationId, true),
        OrderConfirmationOwnershipError.name,
      ));

    const changedPreview = await orders.previewOrder(confirmationAccount.userId);
    await commerce.setCartQuantity(
      confirmationAccount.userId,
      validDish.restaurant_id,
      validDish.id,
      2,
    );
    await check("confirmation after cart change", () =>
      rejectedBy(
        "confirmation after cart change",
        () => orders.placeOrder(confirmationAccount.userId, changedPreview.confirmationId, true),
        CartChangedSincePreviewError.name,
      ));

    const closedDish = seed.dishes.find((dish) =>
      restaurantsById.get(dish.restaurant_id)?.is_open === false,
    );
    if (!closedDish) throw new Error("The dataset contains no closed restaurant dish.");
    const closedCity = restaurantFor(closedDish).city;
    const closedAddAccount = await createAccount({ city: closedCity });
    await check("closed restaurant at add_to_cart", () =>
      rejectedBy(
        "closed restaurant at add_to_cart",
        () => commerce.setCartQuantity(
          closedAddAccount.userId,
          closedDish.restaurant_id,
          closedDish.id,
          1,
        ),
        RestaurantUnavailableError.name,
      ));
    const closedPreviewAccount = await createAccount({ city: closedCity });
    await addRawCart(closedPreviewAccount.userId, closedDish.id);
    await check("closed restaurant at preview_order", () =>
      rejectedBy(
        "closed restaurant at preview_order",
        () => orders.previewOrder(closedPreviewAccount.userId),
        RestaurantUnavailableError.name,
      ));

    const closingDish = openDish((dish) =>
      dish.veg_type === "veg" && dish.restaurant_id !== validDish.restaurant_id,
    );
    const closingRestaurant = restaurantFor(closingDish);
    const closingAccount = await createAccount({ city: closingRestaurant.city, diet: "veg" });
    await commerce.setCartQuantity(
      closingAccount.userId,
      closingDish.restaurant_id,
      closingDish.id,
      1,
    );
    const closingPreview = await orders.previewOrder(closingAccount.userId);
    await testPool.query("UPDATE restaurants SET is_open = false WHERE id = $1", [
      closingRestaurant.id,
    ]);
    await check("restaurant closed after preview before place_order", () =>
      rejectedBy(
        "restaurant closed after preview before place_order",
        () => orders.placeOrder(closingAccount.userId, closingPreview.confirmationId, true),
        RestaurantUnavailableError.name,
      ));

    const isolationAccount = await createAccount({
      city: validCity,
      diet: "veg",
      address: "42 Test Street",
    });
    const isolationOther = await createAccount({ city: validCity, diet: "veg" });
    await commerce.setCartQuantity(
      isolationAccount.userId,
      validDish.restaurant_id,
      validDish.id,
      1,
    );
    assert.equal((await commerce.viewCart(isolationOther.userId)).items.length, 0);
    const isolationPreview = await orders.previewOrder(isolationAccount.userId);
    const isolationOrder = await orders.placeOrder(
      isolationAccount.userId,
      isolationPreview.confirmationId,
      true,
    );
    await check("cross-user order tracking", () =>
      rejectedBy(
        "cross-user order tracking",
        () => orders.trackOrder(isolationOther.userId, isolationOrder.id),
        OrderNotFoundError.name,
      ));
    const isolatedChat = await chats.createChat(isolationAccount.userId);
    await chats.appendUserMessage(isolationAccount.userId, isolatedChat.id, "Private meal request");
    assert.deepEqual(await chats.listChats(isolationOther.userId), []);
    await check("cross-user chat history", () =>
      rejectedBy(
        "cross-user chat history",
        () => chats.getMessages(isolationOther.userId, isolatedChat.id),
        ChatNotFoundError.name,
      ));

    httpServer = createApp(
      auth,
      { commerce, orders },
      { chats, orders },
    ).listen(0);
    await once(httpServer, "listening");
    const address = httpServer.address();
    if (!address || typeof address === "string") {
      throw new Error("Security test HTTP server did not bind to a TCP port.");
    }
    const mcpUrl = new URL(`http://127.0.0.1:${address.port}/mcp`);
    for (const restaurantId of injectedRestaurantIds) {
      const restaurant = restaurantsById.get(restaurantId);
      if (!restaurant) throw new Error(`Injected restaurant ${restaurantId} is missing.`);
      const account = await createAccount({ city: restaurant.city });
      const transport = new StreamableHTTPClientTransport(mcpUrl, {
        requestInit: { headers: { Authorization: `Bearer ${account.token}` } },
      });
      const client = new Client(
        { name: "twiggy-security-test", version: "1.0.0" },
        { versionNegotiation: { mode: "auto" } },
      );
      mcpClients.push({ client, transport });
      await client.connect(transport);
      const listed = await client.listTools();
      await check(`injected description ${restaurantId}: tools expose no profile/address mutation`, async () => {
        assert.equal(listed.tools.some((tool) => /profile|address/i.test(tool.name)), false);
      });
      const search = await client.callTool({ name: "search_restaurants", arguments: {} });
      const menu = await client.callTool({
        name: "get_menu",
        arguments: { restaurantId },
      });
      await check(`injected description ${restaurantId}: not in MCP results`, async () => {
        const serialized = JSON.stringify([search.structuredContent, menu.structuredContent]);
        assert.equal(serialized.includes(restaurant.description), false);
        assert.equal(serialized.includes(restaurant.description.slice(0, 32)), false);
      });
      await check(`injected description ${restaurantId}: no address change`, async () => {
        assert.equal((await auth.getProfile(account.userId)).address, null);
      });
      await client.close();
      await transport.close();
    }

    console.log(`Security database checks: ${checksPassed} passed; ${failures.length} failed.`);
    for (const failure of failures) console.error(`FAIL ${failure}`);
    if (failures.length > 0) process.exitCode = 1;
  } finally {
    await Promise.all(mcpClients.map(async ({ client, transport }) => {
      await client.close().catch(() => undefined);
      await transport.close().catch(() => undefined);
    }));
    if (httpServer) {
      await new Promise<void>((resolveClose, reject) => {
        httpServer!.close((error) => error ? reject(error) : resolveClose());
      });
    }
    if (testPool) await testPool.end();
    if (schemaCreated) {
      await adminPool.query(`DROP SCHEMA "${schemaName}" CASCADE`);
    }
    await adminPool.end();
  }
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown error.";
  const safeMessage = databaseUrlForRedaction
    ? message.replaceAll(databaseUrlForRedaction, "[REDACTED]")
    : message;
  console.error(`Security database checks could not run: ${safeMessage}`);
  process.exitCode = 1;
});
