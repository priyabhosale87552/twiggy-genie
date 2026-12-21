import { createApp } from "./app.js";
import { createDatabasePool } from "./db/pool.js";
import { createAuthService } from "./services/auth.js";
import { PostgresAuthStore } from "./services/postgres-auth-store.js";

const port = Number(process.env.PORT ?? 3000);
const pool = createDatabasePool();
const auth = createAuthService(new PostgresAuthStore(pool));
const app = createApp(auth);

app.listen(port, () => {
  console.log(`API listening on port ${port}`);
});
