import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { Pool } from "pg";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

export function createDatabasePool(): Pool {
  const envText = readFileSync(resolve(repositoryRoot, ".env"), "utf8");
  const databaseUrl = dotenv.parse(envText).DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is missing or empty in the root .env file.");
  }
  return new Pool({ connectionString: databaseUrl });
}
