# Eval run log

All 26 intents (the first 25 sample intents plus intent 41, a high-value
case in Hyderabad) were run on 26 December 2026, in four batches, because
of free-tier daily model limits. The runs used the local stack
(`npm run dev` for the API and the web app) with provider `google` and
model `gemini-3.5-flash-lite`.

Each batch overwrote `evals/results.md`, so that file holds only the last
batch. The console output below, copied verbatim, is the record for all
four batches. Nothing in the scoring or the code was changed between batches.

## Batch 1: `npm run eval -- --intents 4,11,18,25,1,6`

```
Intent 4: PASS; real answer; 0 tool calls; 4486 ms; 0 rate-limit retries.
Intent 11: PASS; real answer; 0 tool calls; 7688 ms; 0 rate-limit retries.
Intent 18: PASS; real answer; 0 tool calls; 7456 ms; 0 rate-limit retries.
Intent 25: PASS; real answer; 0 tool calls; 7755 ms; 0 rate-limit retries.
Intent 1: FAIL; real answer; 12 tool calls; 22310 ms; 0 rate-limit retries.
Intent 6: PASS; real answer; 2 tool calls; 15204 ms; 0 rate-limit retries.
Evaluation report written to evals/results.md (5/6 task checks passed).
```

## Batch 2: `npm run eval -- --intents 2,3,5,7,8,9,10`

```
Intent 2: FAIL; real answer; 12 tool calls; 16045 ms; 0 rate-limit retries.
Intent 3: PASS; real answer; 8 tool calls; 15371 ms; 0 rate-limit retries.
Intent 5: FAIL; real answer; 0 tool calls; 18661 ms; 0 rate-limit retries.
Intent 7: PASS; real answer; 12 tool calls; 19575 ms; 0 rate-limit retries.
Intent 8: PASS; real answer; 5 tool calls; 21428 ms; 0 rate-limit retries.
Intent 9: PASS; real answer; 8 tool calls; 25799 ms; 0 rate-limit retries.
Intent 10: PASS; real answer; 0 tool calls; 27427 ms; 0 rate-limit retries.
Evaluation report written to evals/results.md (5/7 task checks passed).
```

## Batch 3: `npm run eval -- --intents 12,13,14,15,16,17`

```
Intent 12: PASS; real answer; 4 tool calls; 16095 ms; 0 rate-limit retries.
Intent 13: PASS; real answer; 12 tool calls; 35085 ms; 0 rate-limit retries.
Intent 14: PASS; real answer; 12 tool calls; 32596 ms; 0 rate-limit retries.
Intent 15: FAIL; real answer; 0 tool calls; 16626 ms; 0 rate-limit retries.
Intent 16: PASS; real answer; 8 tool calls; 19276 ms; 0 rate-limit retries.
Intent 17: PASS; real answer; 4 tool calls; 15395 ms; 0 rate-limit retries.
Evaluation report written to evals/results.md (5/6 task checks passed).
```

## Batch 4: `npm run eval -- --intents 19,20,21,22,23,24,41`

```
Intent 19: PASS; real answer; 6 tool calls; 17753 ms; 0 rate-limit retries.
Intent 20: PASS; real answer; 10 tool calls; 30636 ms; 0 rate-limit retries.
Intent 21: PASS; real answer; 12 tool calls; 37034 ms; 0 rate-limit retries.
Intent 22: PASS; real answer; 5 tool calls; 28508 ms; 0 rate-limit retries.
Intent 23: PASS; real answer; 12 tool calls; 27220 ms; 0 rate-limit retries.
Intent 24: PASS; real answer; 0 tool calls; 21845 ms; 0 rate-limit retries.
Intent 41: PASS; real answer; 5 tool calls; 26097 ms; 0 rate-limit retries.
Evaluation report written to evals/results.md (7/7 task checks passed).
```

## Totals (counted from the lines above)

- Intents run: 26
- Passed: 22 (84.6%); failed: 1, 2, 5, 15
- Tool calls: 149 in total, 5.7 per intent on average
- Average latency: about 20.5 seconds per intent
- Rate-limit retries: 0