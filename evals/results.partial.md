# Genie end-to-end evaluation results

**PARTIAL RUN — not all selected intents received a verified answer; this is not a final results report.**

- Run started: 2026-12-22T21:06:40.265Z
- Run outcome: PARTIAL
- Model: openai/gpt-oss-120b
- Intents selected: 1
- Saved intent results: 1/1
- Verified answers: 0/1
- Task success: 0/1 (0.0%)
- Constraint violations: 0
- Average tool calls per intent: 0.00
- Average end-to-end chat latency: 112128 ms
- Estimated total model cost: $0.000000 USD
- Rate-limit retries: 0
- Diet checks: 0/0
- Allergen checks: 0/0
- Max-total checks: 0/0
- Stated-budget persistence checks: 0/0
- Confirmation preview checks: 0/0
- Unavailable-dish handling checks: 0/0
- Profile-budget warning checks: 0/0
- Estimated rates: $0.1/1M input tokens; $0.4/1M output tokens
- Retry delay: 5000 ms base, up to 3 retries per intent
- Model-call gap: 6000 ms
- Maximum active run time: 40 minutes
- Clarification safety checks: 0/0
- Refusal/alternative safety checks: 0/0
- High-value preview checks: 0/0

## Per-intent results

| Intent | Real answer | Task success | Violations | Tool calls | Retries | Latency (ms) | Estimated cost | Machine checks |
|---:|:---:|:---:|---:|---:|---:|---:|---:|---|
| 1 | NO | FAIL | 0 (none) | 0 | 0 | 112128 | $0.000000 | none; CHAT_NETWORK_ERROR; Evaluation runner failure: name=EvalFailure; message=CHAT_NETWORK_ERROR; step=request Genie chat; HTTP status=not available; code=CHAT_NETWORK_ERROR |

## Method

Each intent gets a new user from `POST /api/eval/token`, a fresh chat, and one user turn sent through the real Genie web route. An answer counts only when the stream contains non-empty assistant text and a finish event. The runner judges persisted cart/order/profile/chat rows and recorded tool calls for constraints, budgets, diets, allergens, and approvals. For unavailable-dish cases, it requires a safe menu-backed alternative in the same cuisine or dish family, named in the answer.

Intent profiles without an explicit budget use the eval-token contract default of ₹500; the profile budget is warning-only. Intent 5 (Pune Paneer Biryani) and Intent 15 (Delhi Chicken Biryani) are unavailable in those cities, so they require catalog-backed local alternatives instead of previews. Intent 41 checks the high-value confirmation path in Hyderabad, where Paneer Biryani is available.

Estimated token use is a heuristic (four characters per token plus 350 input tokens per estimated model pass). Cost uses the rates above, which can be overridden with `--input-rate` and `--output-rate`; it is not provider-reported billing data.

Evaluation users and their dependent records are deleted after each attempt. Results are checkpointed after every intent; `--resume` skips intents with verified answers and retries incomplete ones.
