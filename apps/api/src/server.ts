import { createApp } from "./app.js";
import { createDatabasePool } from "./db/pool.js";
import { createAuthService } from "./services/auth.js";
import { createCommerceServices } from "./services/commerce.js";
import { createOrderServices } from "./services/orders.js";
import { PostgresAuthStore } from "./services/postgres-auth-store.js";
import { PostgresCommerceStore } from "./services/postgres-commerce-store.js";
import { PostgresOrderStore } from "./services/postgres-order-store.js";

const port = Number(process.env.PORT ?? 3000);
const pool = createDatabasePool();
const auth = createAuthService(new PostgresAuthStore(pool));
const commerce = createCommerceServices(new PostgresCommerceStore(pool), {
  cityCenters: {
    Bengaluru: { lat: 12.9716, lng: 77.5946 },
    Mumbai: { lat: 19.076, lng: 72.8777 },
    Delhi: { lat: 28.6139, lng: 77.209 },
    Hyderabad: { lat: 17.385, lng: 78.4867 },
    Chennai: { lat: 13.0827, lng: 80.2707 },
    Pune: { lat: 18.5204, lng: 73.8567 },
  },
});
const orders = createOrderServices(new PostgresOrderStore(pool));
const app = createApp(auth, { commerce, orders });

app.listen(port, () => {
  console.log(`API listening on port ${port}`);
});
