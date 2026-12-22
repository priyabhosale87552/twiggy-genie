import { loadEnvConfig } from "@next/env";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

export function loadWebEnvironment(): void {
  const cwd = process.cwd();
  const monorepoRoot = existsSync(resolve(cwd, "apps", "web", "package.json"))
    ? cwd
    : resolve(cwd, "../..");
  loadEnvConfig(monorepoRoot);
}
