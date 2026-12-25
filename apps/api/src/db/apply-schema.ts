import { readFile } from "node:fs/promises";
import { createDatabasePool } from "./pool.js";

async function main(): Promise<void> {
  const pool = createDatabasePool();
  try {
    const schema = await readFile(new URL("./schema.sql", import.meta.url), "utf8");
    await pool.query(schema);
    console.log("Applied apps/api/src/db/schema.sql.");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  const databaseUrl = process.env.DATABASE_URL;
  const message = error instanceof Error ? error.message : "Unknown schema application error.";
  console.error(`Schema application failed: ${databaseUrl ? message.replaceAll(databaseUrl, "[REDACTED]") : message}`);
  process.exitCode = 1;
});
