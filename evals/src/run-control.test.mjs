import assert from "node:assert/strict";
import test from "node:test";
import {
  createRunControl,
  hasRealModelAnswer,
  RunDeadlineExceededError,
} from "./run-control.mjs";

test("requires visible text and a finished stream for a real answer", () => {
  assert.equal(hasRealModelAnswer([
    { type: "text-delta", delta: "Found a menu item." },
    { type: "finish" },
  ]), true);
  assert.equal(hasRealModelAnswer([
    { type: "text-delta", delta: "Found a menu item." },
  ]), false);
  assert.equal(hasRealModelAnswer([{ type: "finish" }]), false);
});

test("spaces model calls by the configured gap after the prior call finishes", async () => {
  let time = 0;
  const control = createRunControl({
    modelCallGapMs: 6000,
    maxRuntimeMs: 60_000,
    now: () => time,
    sleep: async (ms) => { time += ms; },
  });

  assert.equal((await control.beforeModelCall()).timeoutMs, 60_000);
  control.afterModelCall();
  assert.equal(time, 0);
  await control.beforeModelCall();
  assert.equal(time, 6000);
});

test("resume honors the remaining gap since the last persisted call", async () => {
  let monotonicTime = 100;
  let wallTime = 10_000;
  const control = createRunControl({
    modelCallGapMs: 6000,
    maxRuntimeMs: 60_000,
    lastModelCallAt: 7000,
    now: () => monotonicTime,
    wallNow: () => wallTime,
    sleep: async (ms) => {
      monotonicTime += ms;
      wallTime += ms;
    },
  });

  await control.beforeModelCall();
  assert.equal(monotonicTime, 3100);
});

test("does not start a call when the gap would exceed the run deadline", async () => {
  let time = 0;
  const control = createRunControl({
    modelCallGapMs: 6000,
    maxRuntimeMs: 5000,
    now: () => time,
    sleep: async (ms) => { time += ms; },
  });

  await control.beforeModelCall();
  control.afterModelCall();
  await assert.rejects(
    control.beforeModelCall(),
    RunDeadlineExceededError,
  );
  assert.equal(time, 0);
});

test("caps the model request timeout to the remaining total run time", async () => {
  let time = 0;
  const control = createRunControl({
    modelCallGapMs: 0,
    maxRuntimeMs: 50_000,
    now: () => time,
    sleep: async (ms) => { time += ms; },
  });
  const timeout = await control.beforeModelCall();
  assert.deepEqual(timeout, { timeoutMs: 50_000, deadlineLimited: true });
  assert.deepEqual(control.requestWindow(), {
    timeoutMs: 15_000,
    deadlineLimited: false,
  });
});
