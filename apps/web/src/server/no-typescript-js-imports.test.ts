import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.isFile() && /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("web TypeScript imports", () => {
  it("does not use relative .js suffixes for TypeScript or TSX targets", () => {
    const invalidImports: string[] = [];

    for (const file of sourceFiles(sourceRoot)) {
      const source = readFileSync(file, "utf8");
      const imports = /(?:from\s*|import\s*\(\s*)["'](\.{1,2}\/[^"']+\.js)["']/g;
      for (const match of source.matchAll(imports)) {
        const base = resolve(dirname(file), match[1].slice(0, -3));
        if (existsSync(`${base}.ts`) || existsSync(`${base}.tsx`)) {
          invalidImports.push(`${file}: ${match[1]}`);
        }
      }
    }

    expect(invalidImports).toEqual([]);
  });
});
