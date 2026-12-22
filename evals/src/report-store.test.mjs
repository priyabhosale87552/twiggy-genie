import assert from "node:assert/strict";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { writeEvaluationReport } from "./report-store.mjs";

test("partial reports never write results.md", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "twiggy-eval-report-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const resultsPath = join(directory, "results.md");
  const partialResultsPath = join(directory, "results.partial.md");

  await writeEvaluationReport({
    resultsPath,
    partialResultsPath,
    content: "**PARTIAL RUN**",
    complete: false,
  });

  assert.equal(await readFile(partialResultsPath, "utf8"), "**PARTIAL RUN**");
  await assert.rejects(access(resultsPath));
});

test("complete results replace the partial report", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "twiggy-eval-complete-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const resultsPath = join(directory, "results.md");
  const partialResultsPath = join(directory, "results.partial.md");

  await writeEvaluationReport({
    resultsPath,
    partialResultsPath,
    content: "COMPLETE",
    complete: true,
  });

  assert.equal(await readFile(resultsPath, "utf8"), "COMPLETE");
  await assert.rejects(access(partialResultsPath));
});
