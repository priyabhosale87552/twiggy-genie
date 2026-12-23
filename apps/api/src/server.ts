import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { createApp } from "./app.js";
import { createDatabasePool } from "./db/pool.js";
import { createAuthService } from "./services/auth.js";
import { createCommerceServices } from "./services/commerce.js";
import { createOrderServices } from "./services/orders.js";
import { createPreferenceMemoryService } from "./services/preference-memory.js";
import { createChatServices } from "./services/chats.js";
import { PostgresAuthStore } from "./services/postgres-auth-store.js";
import { PostgresChatStore } from "./services/postgres-chat-store.js";
import { PostgresCommerceStore } from "./services/postgres-commerce-store.js";
import { PostgresOrderStore } from "./services/postgres-order-store.js";
import { PostgresPreferenceMemoryStore } from "./services/postgres-order-store.js";
import { shouldEnforceRestaurantHours } from "./runtime-config.js";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
dotenv.config({ path: resolve(repositoryRoot, ".env") });

const port = Number(process.env.PORT ?? 3000);
const pool = createDatabasePool();
const auth = createAuthService(new PostgresAuthStore(pool));
const cityCenters = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};
const enforceHours = shouldEnforceRestaurantHours(process.env.ENFORCE_HOURS);
const commerce = createCommerceServices(new PostgresCommerceStore(pool), {
  cityCenters,
  enforceHours,
});
const orders = createOrderServices(new PostgresOrderStore(pool), { cityCenters, enforceHours });
const preferenceMemory = createPreferenceMemoryService(new PostgresPreferenceMemoryStore(pool), commerce);
const chats = createChatServices(new PostgresChatStore(pool));
const orderEventPollIntervalMs = Number(process.env.ORDER_EVENT_POLL_INTERVAL_MS ?? 1_000);
const app = createApp(auth, { commerce, orders }, {
  commerce, chats, orders, preferenceMemory, orderEventPollIntervalMs,
});

app.listen(port, () => {
  console.log(`API listening on port ${port}`);
});
