import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  completedIntentIds,
  createCheckpoint,
  hasRealAnswersForAll,
  readCheckpoint,
  upsertCheckpointResult,
  writeCheckpoint,
} from "./run-checkpoint.mjs";

test("checkpoint updates preserve order and only completed answers are skipped", () => {
  const initial = createCheckpoint([5, 15], "2026-12-22T00:00:00.000Z", {
    modelCallGapMs: 6000,
    maxRuntimeMs: 40 * 60 * 1000,
  });
  const first = upsertCheckpointResult(initial, {
    id: 5,
    realModelAnswer: true,
    taskSuccess: false,
  }, 12_000);
  const next = upsertCheckpointResult(first, {
    id: 15,
    realModelAnswer: false,
    taskSuccess: false,
  }, 24_000);

  assert.deepEqual(next.results.map((result) => result.id), [5, 15]);
  assert.deepEqual([...completedIntentIds(next)], [5]);
  assert.equal(next.elapsedMs, 24_000);
  assert.equal(hasRealAnswersForAll([5, 15], next.results), false);
  assert.equal(hasRealAnswersForAll([5], next.results), true);
});

test("checkpoint writes are resumable and reject a different selected intent set", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "twiggy-eval-checkpoint-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "checkpoint.json");
  const checkpoint = createCheckpoint([4, 5], "2026-12-22T00:00:00.000Z", {
    modelCallGapMs: 6000,
    maxRuntimeMs: 40 * 60 * 1000,
  });
  await writeCheckpoint(path, checkpoint);
  await writeCheckpoint(path, upsertCheckpointResult(checkpoint, {
    id: 4,
    realModelAnswer: true,
    taskSuccess: true,
  }, 8000));

  const resumed = await readCheckpoint(path, [4, 5]);
  assert.deepEqual(resumed.selectedIntentIds, [4, 5]);
  assert.deepEqual([...completedIntentIds(resumed)], [4]);
  assert.deepEqual((await readCheckpoint(path)).selectedIntentIds, [4, 5]);
  assert.equal(JSON.parse(await readFile(path, "utf8")).version, 1);
  await assert.rejects(
    readCheckpoint(path, [4]),
    (error) => error.code === "RESUME_INTENT_SET_MISMATCH",
  );
});

test("resume reports a missing checkpoint explicitly", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "twiggy-eval-missing-"));
  context.after(() => rm(directory, { recursive: true, force: true }));

  await assert.rejects(
    readCheckpoint(join(directory, "missing.json"), [4]),
    (error) => error.code === "RESUME_CHECKPOINT_NOT_FOUND",
  );
});
