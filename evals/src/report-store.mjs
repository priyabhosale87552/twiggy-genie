import { unlink, writeFile } from "node:fs/promises";

export async function writeEvaluationReport({
  resultsPath,
  partialResultsPath,
  content,
  complete,
}) {
  if (!complete) {
    await writeFile(partialResultsPath, content, "utf8");
    return false;
  }

  await writeFile(resultsPath, content, "utf8");
  await unlink(partialResultsPath).catch((error) => {
    if (error?.code !== "ENOENT") throw error;
  });
  return true;
}
