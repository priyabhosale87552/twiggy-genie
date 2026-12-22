import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  createFailureDiagnostic,
  formatFailureDiagnostic,
  parseArgs,
  parseSse,
  recordRunnerFailure,
} from "./run.mjs";
import { DailyQuotaError, RateLimitError } from "./retry.mjs";

function encodeEvents(events) {
  return `${events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")}data: [DONE]\n\n`;
}

test("runner options default to paced model calls and a 40-minute total runtime", () => {
  const options = parseArgs([]);
  assert.equal(options.modelCallGapMs, 6000);
  assert.equal(options.maxRuntimeMs, 40 * 60 * 1000);
  assert.equal(options.resume, false);
});

test("runner accepts configurable call gap, runtime, and resume", () => {
  const options = parseArgs([
    "--model-call-gap-ms", "1200",
    "--max-runtime-minutes", "15",
    "--resume",
  ]);
  assert.equal(options.modelCallGapMs, 1200);
  assert.equal(options.maxRuntimeMs, 15 * 60 * 1000);
  assert.equal(options.modelCallGapExplicit, true);
  assert.equal(options.maxRuntimeExplicit, true);
  assert.equal(options.resume, true);
});

test("runner accepts --intents as the explicit intent selector", () => {
  const options = parseArgs(["--intents", "1,6"]);
  assert.deepEqual(options.ids, [1, 6]);
  assert.equal(options.selectionExplicit, true);
});

test("runner rejects negative gaps and non-positive run limits", () => {
  assert.throws(() => parseArgs(["--model-call-gap-ms", "-1"]), {
    code: "INVALID_MODEL_CALL_GAP",
  });
  assert.throws(() => parseArgs(["--max-runtime-minutes", "0"]), {
    code: "INVALID_MAX_RUNTIME",
  });
});

test("SSE parser requires a completed assistant answer", () => {
  const events = [
    { type: "text-delta", id: "text-1", delta: "Here is a safe option." },
    { type: "finish", finishReason: "stop" },
  ];
  assert.deepEqual(parseSse(encodeEvents(events)), events);
  assert.throws(
    () => parseSse(encodeEvents([{ type: "finish", finishReason: "stop" }])),
    { code: "CHAT_STREAM_NO_REAL_ANSWER" },
  );
});

test("SSE parser classifies daily quota as fatal and ordinary rate limits as retryable", () => {
  assert.throws(
    () => parseSse(encodeEvents([{
      type: "error",
      errorText: "The model provider's daily quota is exhausted.",
    }])),
    DailyQuotaError,
  );
  assert.throws(
    () => parseSse(encodeEvents([{
      type: "error",
      errorText: "Genie is temporarily rate-limited. Please retry after a short delay.",
    }])),
    RateLimitError,
  );
});

test("pre-intent failures print sanitized diagnostics and write a partial report", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "twiggy-eval-failure-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const resultsFile = join(directory, "results.md");
  const partialResultsFile = join(directory, "results.partial.md");
  const error = Object.assign(
    new Error(
      "Request failed for postgres://eval-user:db-password@db.example/app; " +
      "Authorization: Bearer secret-token-value",
    ),
    { name: "DatabaseError", code: "DATABASE_HTTP_503", httpStatus: 503 },
  );
  const messages = [];

  await recordRunnerFailure({
    error,
    step: "connect to database",
    options: parseArgs([]),
    resultsFile,
    partialResultsFile,
    log: (message) => messages.push(message),
  });

  const report = await readFile(partialResultsFile, "utf8");
  assert.match(messages[0], /name=DatabaseError/);
  assert.match(messages[0], /step=connect to database/);
  assert.match(messages[0], /HTTP status=503/);
  assert.match(report, /\*\*PARTIAL RUN/);
  assert.match(report, /Failure detail:/);
  assert.doesNotMatch(`${messages[0]}\n${report}`, /db-password|secret-token-value|eval-user/);
  await assert.rejects(readFile(resultsFile, "utf8"));
});

test("stream quota failures retain their failing step and HTTP status", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "twiggy-eval-quota-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const diagnostic = createFailureDiagnostic(
    Object.assign(new DailyQuotaError(), {
      step: "parse Genie streamed response",
      httpStatus: 200,
    }),
    "delete eval user",
  );

  assert.equal(diagnostic.step, "parse Genie streamed response");
  assert.equal(diagnostic.httpStatus, 200);
  assert.match(formatFailureDiagnostic(diagnostic), /HTTP status=200/);

  const partialResultsFile = join(directory, "results.partial.md");
  await recordRunnerFailure({
    error: Object.assign(new DailyQuotaError(), {
      step: "parse Genie streamed response",
      httpStatus: 200,
    }),
    step: "delete eval user",
    options: parseArgs([]),
    partialResultsFile,
    resultsFile: join(directory, "results.md"),
    log: () => {},
  });
  assert.match(await readFile(partialResultsFile, "utf8"), /step=parse Genie streamed response; HTTP status=200/);
});
