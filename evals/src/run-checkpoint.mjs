import { rename, unlink, writeFile, readFile } from "node:fs/promises";

export const checkpointVersion = 1;

export function createCheckpoint(selectedIntentIds, startedAt, options) {
  return {
    version: checkpointVersion,
    startedAt,
    selectedIntentIds,
    modelCallGapMs: options.modelCallGapMs,
    maxRuntimeMs: options.maxRuntimeMs,
    elapsedMs: 0,
    lastModelCallAt: null,
    results: [],
  };
}

export function upsertCheckpointResult(checkpoint, result, elapsedMs) {
  const resultById = new Map(checkpoint.results.map((item) => [item.id, item]));
  resultById.set(result.id, result);
  return {
    ...checkpoint,
    elapsedMs,
    results: checkpoint.selectedIntentIds
      .map((id) => resultById.get(id))
      .filter(Boolean),
  };
}

export function completedIntentIds(checkpoint) {
  return new Set(
    checkpoint.results
      .filter((result) => result.realModelAnswer === true)
      .map((result) => result.id),
  );
}

export function hasRealAnswersForAll(selectedIntentIds, results) {
  const answers = new Set(
    results
      .filter((result) => result.realModelAnswer === true)
      .map((result) => result.id),
  );
  return selectedIntentIds.every((id) => answers.has(id));
}

export async function readCheckpoint(path, selectedIntentIds = null) {
  let checkpoint;
  try {
    checkpoint = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") {
      throw Object.assign(new Error("No saved eval run is available to resume."), {
        code: "RESUME_CHECKPOINT_NOT_FOUND",
      });
    }
    throw Object.assign(new Error("The saved eval run checkpoint is invalid."), {
      code: "RESUME_CHECKPOINT_INVALID",
    });
  }

  if (
    checkpoint?.version !== checkpointVersion ||
    !Array.isArray(checkpoint.selectedIntentIds) ||
    !Array.isArray(checkpoint.results) ||
    !Number.isFinite(checkpoint.elapsedMs) ||
    !Number.isFinite(checkpoint.modelCallGapMs) ||
    !Number.isFinite(checkpoint.maxRuntimeMs) ||
    !(checkpoint.lastModelCallAt === null || Number.isFinite(checkpoint.lastModelCallAt))
  ) {
    throw Object.assign(new Error("The saved eval run checkpoint is invalid."), {
      code: "RESUME_CHECKPOINT_INVALID",
    });
  }
  const selectedIds = new Set(checkpoint.selectedIntentIds);
  if (selectedIds.size !== checkpoint.selectedIntentIds.length) {
    throw Object.assign(new Error("The saved eval run checkpoint is invalid."), {
      code: "RESUME_CHECKPOINT_INVALID",
    });
  }
  const resultIds = new Set();
  for (const result of checkpoint.results) {
    if (
      !result ||
      !selectedIds.has(result.id) ||
      resultIds.has(result.id) ||
      typeof result.realModelAnswer !== "boolean"
    ) {
      throw Object.assign(new Error("The saved eval run checkpoint is invalid."), {
        code: "RESUME_CHECKPOINT_INVALID",
      });
    }
    resultIds.add(result.id);
  }
  if (selectedIntentIds && (
    checkpoint.selectedIntentIds.length !== selectedIntentIds.length ||
    checkpoint.selectedIntentIds.some((id, index) => id !== selectedIntentIds[index])
  )) {
    throw Object.assign(new Error("The selected intents do not match the saved eval run."), {
      code: "RESUME_INTENT_SET_MISMATCH",
    });
  }
  return checkpoint;
}

export async function writeCheckpoint(path, checkpoint) {
  const temporaryPath = `${path}.${process.pid}.tmp`;
  try {
    await writeFile(temporaryPath, `${JSON.stringify(checkpoint, null, 2)}\n`, "utf8");
    await rename(temporaryPath, path);
  } catch (error) {
    await unlink(temporaryPath).catch(() => undefined);
    throw error;
  }
}
