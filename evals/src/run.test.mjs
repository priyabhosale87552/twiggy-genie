import assert from "node:assert/strict";
import test from "node:test";
import { parseArgs, parseSse } from "./run.mjs";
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
