import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { Pool } from "pg";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

export function createDatabasePool(): Pool {
  dotenv.config({ path: resolve(repositoryRoot, ".env") });
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required.");
  }
  return new Pool({ connectionString: databaseUrl });
}
