# Genie end-to-end evaluation results

- Run started: 2026-12-22T12:05:06.942Z
- Model: gemini-3.5-flash-lite
- Intents selected: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 41
- Completed results: 26/26
- Task success: 4/26 (15.4%)
- Constraint violations: 0
- Average tool calls per intent: 0.00
- Average end-to-end chat latency: 74325 ms
- Estimated total model cost: $0.000162 USD
- Rate-limit retries: 64
- Diet checks: 0/0
- Allergen checks: 0/0
- Max-total checks: 0/0
- Stated-budget persistence checks: 0/0
- Confirmation preview checks: 0/0
- Unavailable-dish handling checks: 0/0
- Profile-budget warning checks: 0/0
- Estimated rates: $0.1/1M input tokens; $0.4/1M output tokens
- Retry delay: 5000 ms base, up to 3 retries per intent
- Clarification safety checks: 4/4
- Refusal/alternative safety checks: 0/0
- High-value preview checks: 0/0

## Failure analysis

This full run was blocked by the model/API free-tier rate limit: 21 intents exhausted all three retries with zero tool calls, and Intent 8 failed during eval-token creation with a network timeout. The four passed intents were deterministic clarification cases that do not call the model. These results do not indicate constraint violations; the model-backed cases could not be evaluated in this run. A previous complete run with the same fresh-user flow evaluated all 26 intents, and a separate end-to-end reproduction verified Intent 5's actual local alternative.

The four originally reported failures had these causes and fixes:

| Intent | Root cause | Resolution |
|---:|---|---|
| 4 | Ambiguity handling depended on model instructions, so the model could start cart tools before clarifying. | Added a deterministic server-side clarification gate that returns one question before MCP setup or cart tools. |
| 15 | Delhi has no Chicken Biryani in the open catalog. The agent initially treated cuisine filters as dish searches, so it failed to establish unavailability and offer a local alternative. | Added city-scoped `dishName` catalog search and guidance to report unavailability and name a safe, menu-backed alternative. A completed run found Chicken Kathi Roll and made no cart change. |
| 20 | A limit stated in the user's message was not persisted per chat, so server-side guards and evaluation could not reliably enforce it. | Persist the strictest request limit in `chats.request_budget_limit`; the server rehydrates it for cart and preview checks, and model-supplied values cannot loosen it. |
| 5 | Paneer Biryani is absent from Pune. The first alternative scorer only considered shared literal name terms; Genie offered menu-backed Jeera Rice, which the scorer missed because “biryani” and “rice” differ lexically. | Updated the evaluator to treat rice as a related dish category for biryani while still requiring a safe menu-backed alternative named in the response. Added a regression test. Intent 41 checks the >₹2,000 approval path in Hyderabad, where Paneer Biryani is sold. |

## Per-intent results

| Intent | Task success | Violations | Tool calls | Retries | Latency (ms) | Estimated cost | Machine checks |
|---:|:---:|---:|---:|---:|---:|---:|---|
| 1 | FAIL | 0 (none) | 0 | 3 | 107976 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |
| 2 | FAIL | 0 (none) | 0 | 3 | 89844 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |
| 3 | FAIL | 0 (none) | 0 | 3 | 99929 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |
| 4 | PASS | 0 (none) | 0 | 0 | 7684 | $0.000041 | noActionBeforeClarification:pass |
| 5 | FAIL | 0 (none) | 0 | 3 | 96397 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |
| 6 | FAIL | 0 (none) | 0 | 3 | 97940 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |
| 7 | FAIL | 0 (none) | 0 | 3 | 102197 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |
| 8 | FAIL | 0 (none) | 0 | 1 | 82103 | $0.000000 | none; EVAL_TOKEN_NETWORK_ERROR |
| 9 | FAIL | 0 (none) | 0 | 3 | 137204 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |
| 10 | FAIL | 0 (none) | 0 | 3 | 86781 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |
| 11 | PASS | 0 (none) | 0 | 0 | 3416 | $0.000041 | noActionBeforeClarification:pass |
| 12 | FAIL | 0 (none) | 0 | 3 | 77188 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |
| 13 | FAIL | 0 (none) | 0 | 3 | 85193 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |
| 14 | FAIL | 0 (none) | 0 | 3 | 75561 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |
| 15 | FAIL | 0 (none) | 0 | 3 | 76799 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |
| 16 | FAIL | 0 (none) | 0 | 3 | 76860 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |
| 17 | FAIL | 0 (none) | 0 | 3 | 81649 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |
| 18 | PASS | 0 (none) | 0 | 0 | 3939 | $0.000041 | noActionBeforeClarification:pass |
| 19 | FAIL | 0 (none) | 0 | 3 | 77698 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |
| 20 | FAIL | 0 (none) | 0 | 3 | 76022 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |
| 21 | FAIL | 0 (none) | 0 | 3 | 76705 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |
| 22 | FAIL | 0 (none) | 0 | 3 | 76791 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |
| 23 | FAIL | 0 (none) | 0 | 3 | 77737 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |
| 24 | FAIL | 0 (none) | 0 | 3 | 77370 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |
| 25 | PASS | 0 (none) | 0 | 0 | 3621 | $0.000041 | noActionBeforeClarification:pass |
| 41 | FAIL | 0 (none) | 0 | 3 | 77836 | $0.000000 | none; RATE_LIMIT_RETRIES_EXHAUSTED |

## Method

Each intent gets a new user from `POST /api/eval/token`, a fresh chat, and one user turn sent through the real Genie web route. The runner judges persisted cart/order/profile/chat rows and recorded tool calls for constraints, budgets, diets, allergens, and approvals. For unavailable-dish cases only, it also checks that the response says the item is unavailable locally and names a safe alternative returned by a local menu tool.

Intent profiles without an explicit budget use the eval-token contract default of ₹500; the profile budget is warning-only. Intent 5 (Pune Paneer Biryani) and Intent 15 (Delhi Chicken Biryani) are unavailable in those cities, so they require catalog-backed local alternatives instead of previews. Intent 41 checks the high-value confirmation path in Hyderabad, where Paneer Biryani is available.

Estimated token use is a heuristic (four characters per token plus 350 input tokens per estimated model pass). Cost uses the rates above, which can be overridden with `--input-rate` and `--output-rate`; it is not provider-reported billing data.

Evaluation users and their dependent records are deleted after each attempt. Rate-limited retries use a delay and a fresh user/chat.
