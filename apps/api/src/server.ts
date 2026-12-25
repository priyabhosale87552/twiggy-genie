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
import { DEFAULT_ORDER_STATUS_TIMING } from "./services/orders.js";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
dotenv.config({ path: resolve(repositoryRoot, ".env") });

const port = Number(process.env.PORT ?? 3000);
if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
  throw new RangeError("PORT must be an integer from 1 to 65535.");
}
const pool = createDatabasePool();
const authTokenTtlMs = Number(process.env.AUTH_TOKEN_TTL_MS ?? 24 * 60 * 60 * 1_000);
if (!Number.isSafeInteger(authTokenTtlMs) || authTokenTtlMs < 1) {
  throw new RangeError("AUTH_TOKEN_TTL_MS must be a positive integer.");
}
const auth = createAuthService(new PostgresAuthStore(pool), { tokenTtlMs: authTokenTtlMs });
const cityCenters = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};
const enforceHours = shouldEnforceRestaurantHours(process.env.ENFORCE_HOURS);
const statusTiming = {
  acceptedAfterMs: Number(process.env.ORDER_ACCEPTED_AFTER_MS ?? DEFAULT_ORDER_STATUS_TIMING.acceptedAfterMs),
  preparingAfterMs: Number(process.env.ORDER_PREPARING_AFTER_MS ?? DEFAULT_ORDER_STATUS_TIMING.preparingAfterMs),
  outForDeliveryAfterMs: Number(process.env.ORDER_OUT_FOR_DELIVERY_AFTER_MS ?? DEFAULT_ORDER_STATUS_TIMING.outForDeliveryAfterMs),
  deliveredAfterMs: Number(process.env.ORDER_DELIVERED_AFTER_MS ?? DEFAULT_ORDER_STATUS_TIMING.deliveredAfterMs),
};
const commerce = createCommerceServices(new PostgresCommerceStore(pool), {
  cityCenters,
  enforceHours,
});
const orders = createOrderServices(new PostgresOrderStore(pool), { cityCenters, enforceHours, statusTiming });
const preferenceMemory = createPreferenceMemoryService(new PostgresPreferenceMemoryStore(pool), commerce);
const chats = createChatServices(new PostgresChatStore(pool));
const orderEventPollIntervalMs = Number(process.env.ORDER_EVENT_POLL_INTERVAL_MS ?? 1_000);
if (!Number.isFinite(orderEventPollIntervalMs) || orderEventPollIntervalMs < 1) {
  throw new RangeError("ORDER_EVENT_POLL_INTERVAL_MS must be at least 1.");
}
const app = createApp(auth, { commerce, orders }, {
  commerce, chats, orders, preferenceMemory, orderEventPollIntervalMs,
});
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
if (!Number.isSafeInteger(trustProxyHops) || trustProxyHops < 0) {
  throw new RangeError("TRUST_PROXY_HOPS must be a non-negative integer.");
}
app.set("trust proxy", trustProxyHops);

app.listen(port, () => {
  console.log(`API listening on port ${port}`);
});
