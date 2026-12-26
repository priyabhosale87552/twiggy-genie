# Twiggy Genie

Twiggy Genie is a food-ordering project with a TypeScript commerce API, a web chat agent, and an authenticated MCP server. The REST API and MCP tools share commerce and order services, with bearer-token identity and per-user carts, chats, and orders. Genie streams replies and tool traces, while code enforces dish eligibility, budget limits, and order confirmation rules.

## Live links

| Service | Link |
| --- | --- |
| Web app | https://twiggy-genie-nine-lyart.vercel.app |
| API health | https://twiggy-api-s4gd.onrender.com/health |
| MCP Streamable HTTP | https://twiggy-api-s4gd.onrender.com/mcp |

The API runs on a free host. After a quiet period, its first request can take up to a minute while the service wakes up.

## Quick start for evaluators

Create a fresh test user with `POST /api/eval/token`. This example profile is vegetarian in Pune, avoids peanuts, and has a profile budget of ₹500. The profile budget is a preview warning, not a hard cap.

### PowerShell

```powershell
$body = @{
  diet = "veg"
  allergens = @("peanut")
  city = "Pune"
  budget = 500
} | ConvertTo-Json -Compress

$result = Invoke-RestMethod `
  -Method Post `
  -Uri "https://twiggy-api-s4gd.onrender.com/api/eval/token" `
  -ContentType "application/json" `
  -Body $body
$token = $result.token
```

### curl

```sh
curl -X POST 'https://twiggy-api-s4gd.onrender.com/api/eval/token' \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Pune","budget":500}'
```

The response is `{"token":"<TOKEN>"}`. Authenticated MCP requests use `Authorization: Bearer <TOKEN>`. Keep the token private.

### MCP Inspector

```sh
npx @modelcontextprotocol/inspector --transport http --server-url https://twiggy-api-s4gd.onrender.com/mcp --header "Authorization: Bearer $token"
```

### Cursor

Add this remote server entry to Cursor's `mcp.json`:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-api-s4gd.onrender.com/mcp",
      "headers": {
        "Authorization": "Bearer <TOKEN>"
      }
    }
  }
}
```

### Claude Desktop

Use the `mcp-remote` bridge in `claude_desktop_config.json`, then restart Claude Desktop. The no-space header value avoids a Windows bug.

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://twiggy-api-s4gd.onrender.com/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      "env": {"AUTH_HEADER": "Bearer <TOKEN>"}
    }
  }
}
```

## MCP tools

All tools use the bearer token's user identity. Dish and restaurant descriptions are not returned by these tool schemas.

| Tool | Input | Output |
| --- | --- | --- |
| `search_restaurants` | Optional cuisine, dish name, veg, price, rating, spice, and ETA filters | Restaurants, exact/near dish matches, safe local suggestions, match status |
| `get_menu` | Restaurant id; optional budget and minimum spice | Restaurant fields and safe menu dishes |
| `add_to_cart` | Dish id, quantity, optional restaurant id and request budget | Updated cart |
| `view_cart` | Empty object | Current user's cart and total |
| `preview_order` | Optional request budget | Cart items, total, ETA, expiry, and confirmation id |
| `place_order` | Confirmation id; optional high-value confirmation | Placed order and current status |
| `track_order` | Order id | Current user's order, status, and ETA |
| `cancel_order` | Order id | Cancelled order when its status permits cancellation |

## Why `place_order` needs a confirmation id

`preview_order` returns a single-use confirmation id that expires after 10 minutes and is tied to the authenticated user and exact cart revision. `place_order` rechecks the current cart, prices, safety rules, and confirmation state in code before creating the order. A cart change invalidates the confirmation. Genie also requires explicit user approval after the preview and a separate confirmation for totals above ₹2,000; the database confirmation is authoritative for MCP and API placement.

## Guardrails

| Rule | Enforcement in code |
| --- | --- |
| Allergens | Shared eligibility and order rechecks in `apps/api/src/services/commerce.ts` and `apps/api/src/services/orders.ts`; allergen predicates in `apps/api/src/domain/safety.ts` |
| Diet | Shared eligibility in `apps/api/src/services/commerce.ts` and `apps/api/src/domain/safety.ts`, rechecked when an order is placed |
| Stated budget limit | Parsed from the user's own chat and enforced by `apps/api/src/services/commerce.ts` and `apps/api/src/services/orders.ts` |
| Second approval above ₹2,000 | `apps/api/src/services/orders.ts` requires the high-value confirmation flag during placement |
| Closed restaurants | Search, menus, and cart checks in `apps/api/src/services/commerce.ts`; placement rechecks in `apps/api/src/services/orders.ts` |
| Injected restaurant text | Tool results omit restaurant descriptions; service outputs are exposed through `apps/api/src/mcp.ts` |

## Feature checklist

- **M1 — Auth and profile: implemented.** Signup, login, logout with token revocation, address, veg/non-veg/Jain/eggetarian diet, allergens, budget, and user-scoped carts, chats, and orders.
- **M2 — Commerce API: implemented.** Authenticated REST filters for cuisine, veg, price, rating, spice, dish, and ETA; menus, carts, and orders; `PLACED`, `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, `DELIVERED`, and `CANCELLED` status handling; closed-restaurant checks.
- **M3 — MCP server: implemented.** Eight tools with typed schemas, bearer authentication, and confirmation-checked order placement.
- **M4 — Genie: implemented.** Multi-turn chat, cart edits, a one-question clarification gate, preview before placement, and explicit approval handling.
- **M5 — Guardrails: implemented.** Code-enforced diet, allergens, stated budgets, high-value confirmation, and untrusted restaurant data handling.
- **M6 — Evaluations: implemented.** The runner handles sample intents and reports task success, constraint violations, average tool calls, latency, and estimated cost. Recorded results are below.
- **G1 — Tool trace: implemented.** Chat displays code-built tool summaries with running, done, and failed states and sanitized details.
- **G2 — Preference memory: implemented.** Per-user order history can suggest usual dishes; suggestions still go through current safety and price checks. Users can clear history.
- **G3 — Live tracking: implemented.** Chat receives SSE order status updates; the browser falls back to polling the authenticated orders route if the stream errors.
- **Bonus — Hinglish and Hindi: implemented.** Roman Hinglish and Devanagari input normalization, approval/refusal parsing, and reply-style selection.
- **Bonus — Voice: implemented.** Browser Web Speech API input and speech synthesis output when supported. Spoken approval directs the user to tap the preview button; it cannot place an order by itself.
- **Suggestions: implemented for unavailable dishes.** Safe alternatives are suggested when a dish is unavailable.

## Assumptions from `docs/decisions.md`

- `veg` allows veg dishes; `eggetarian` allows veg and egg; `jain` requires a veg, Jain-friendly dish; `nonveg` allows all catalog diet types.
- ETA is prep time plus straight-line travel time at 20 km/h. If there is no delivery address, the city centre is used.
- A budget stated in a request is a hard total limit. The profile budget is the default budget context and is warning-only in the preview, not an order cap. If neither is present, there is no budget limit.
- Totals above ₹2,000 need a second confirmation.
- A confirmation expires after 10 minutes, is single-use, and is invalidated by any cart change. Preview does not clear the cart; successful placement does.
- Dish variants are identified by dish id.
- Cancellation is permitted only while the order is `PLACED` or `ACCEPTED`.
- `is_open: false` always blocks ordering. India-time opening-hours checks are disabled by default and can be enabled with `ENFORCE_HOURS`.
- Order statuses are derived from order age using configurable timing thresholds.

## Eval results

Run on the local stack with gemini-3.5-flash-lite. 26 intents (the first 25
sample intents plus intent 41, a high-value case in Hyderabad), run in four
batches on 26 December 2026 because of free-tier daily model limits. The
per-intent console output of every batch is in `evals/run-log.md`. The
runner is `npm run eval` (see `evals/README.md`) and judges persisted
database state and recorded tool calls, not the model's wording.

| Metric | Result |
|---|---|
| Task success | 22/26 (84.6%) |
| Constraint violations | 0 in the last batch's report (batch 4, the only report file kept; each batch overwrote the previous one) |
| Average tool calls | 5.7 per intent (149 in total) |
| Average latency | about 20.5 s per intent |
| Estimated cost | $0.004029 USD for batch 4 (an estimate from token counts, not provider billing) |

Four of the intents (4, 11, 18 and 25) are ambiguous requests such as
"something nice". They are answered by a code gate with no model call, so
they cost nothing and passed in 4 to 8 seconds.

### Failures

| Intent | Request | Observed |
|---|---|---|
| 1 | Spicy veg under ₹300 in 30 minutes, no peanuts (Bengaluru) | Used all 12 tool calls and did not finish |
| 2 | Light Jain lunch (Mumbai) | Used all 12 tool calls and did not finish |
| 5 | 10 paneer biryanis (Pune) | No tool calls. Pune has no Paneer Biryani in the dataset |
| 15 | Chicken biryani for two (Delhi) | No tool calls. Delhi has no Chicken Biryani in the dataset |

Intents 1 and 2 are a model weakness: the model kept searching and loading
menus until the per-turn tool-call limit instead of choosing a dish. Intents
5 and 15 ask for a dish that the city does not sell, so the correct outcome
is to say so and offer a safe alternative from the same family. In these two
runs the scorer found no menu-backed alternative in the answer, so they are
counted as failures. I have not changed the scoring to make them pass.

### Fixes made during the project

- **"Something nice" acted before asking.** Intent 4 first failed because the
  model started cart tools before asking a question. The clarification is now
  a code gate that runs before any tools exist for that turn.
- **A different spelling made a dish "unavailable".** "kadhai" and "karahi"
  did not match "Kadai Paneer", so Genie said it was not sold. Dish matching
  is now tolerant of spelling variants and happens in the shared service.
- **Listed options could fail when chosen.** Search and the cart used different
  filters. All listings and adds now use one shared eligibility function.

### Known limits

- Free-tier model quotas limit how often the full set can be run per day.
  Use `--resume` to continue after a quota stop.
- Free hosting sleeps when idle, so the first request may be slow. A monitor
  pings `/health` every five minutes.
- The clarification gate is pattern-based, so unusual phrasings may reach the model.

## Project layout and local development

| Path | Contents |
|---|---|
| `apps/api/src/services` and `apps/api/src/domain` | Shared commerce, order, auth, and safety rules |
| `apps/api/src/mcp.ts` | Authenticated MCP tools |
| `apps/web/src/app` and `apps/web/src/components` | Next.js routes and chat UI |
| `apps/web/src/server` and `apps/web/src/lib` | Genie orchestration, server helpers, and client logic |
| `evals` | Evaluation runner and reports |
| `ARCHITECTURE.md` | Architecture, confirmation flow, guardrails, simulator, and limits |

Install dependencies with `npm install`. Configure local environment variables from `.env.example`. Run `npm run dev` for the API and `npm run dev:web` for the web app in separate terminals. Run all tests with `npm test`. Apply a database schema change from a developer machine with `npm run db:schema`. Run the real evaluation suite with `npm run eval`; see `evals/README.md` for its options.

## REST API

All routes below require `Authorization: Bearer <token>`. The token is the only source of user identity. These routes call the same commerce and order services as MCP. Input errors return `400`; service errors return JSON with an `error` field and an appropriate status.

| Method and path | Input | Result |
|---|---|---|
| `GET /api/restaurants` | Optional `cuisine`, `veg`, `minPrice`, `maxPrice`, `minRating`, `maxEta`, `spice`, `dish` query filters | Safe local restaurant and dish search results |
| `GET /api/restaurants/:id/menu` | Restaurant id in path | Restaurant details and safe menu, without descriptions |
| `GET /api/cart` | None | Authenticated user's safe cart |
| `PUT /api/cart/items` | `{ "dishId": "...", "quantity": 1 }`; `quantity: 0` removes it | Updated cart |
| `POST /api/orders/preview` | Optional `{ "budgetLimit": 500 }` | Cart preview and confirmation id |
| `POST /api/orders` | `{ "confirmationId": "...", "highValueConfirmed": false }` | Places a confirmed order |
| `GET /api/orders/:id` | Order id in path | Authenticated user's order status |
| `POST /api/orders/:id/cancel` | Empty body | Cancels an eligible order |

`POST /api/orders` requires an unexpired, unused confirmation created by a preview for the same user and unchanged cart revision.

## Opening hours and budgets

Restaurants with `is_open: false` are always blocked. The optional India-time opening-hours check is disabled by default in every environment and can be enabled with `ENFORCE_HOURS`.

A budget stated in a Genie user message is parsed on the server and applied as a hard cart-total limit during cart updates and order preview, then rechecked when placing the confirmed order. The browser sends only the user's message; model-facing tools cannot provide or raise this limit. The server carries the parsed limit into MCP service calls. A profile's default budget is informational: if the preview total exceeds it, the preview warns the user and asks whether they want to continue, but does not block the order. Totals above ₹2,000 still require a separate approval. The strictest explicit limit is persisted per chat and is never raised by a later message or model tool call. Vague requests are answered with one clarifying prompt before the server creates MCP tools for that turn.

## Deployment

The API runs on Render. Use the repository root as its working directory so npm workspaces resolve dependencies. Configure its build command as:

```sh
npm install --include=dev && npm run build --workspace @twiggy/api
```

Set its start command to `npm run start --workspace @twiggy/api`. The web app runs on Vercel with root directory `apps/web`. The database runs on Neon. The database tables and data already exist; run `npm run db:schema` from a developer machine when the schema changes.

The API liveness endpoint is `GET /health`. The public evaluation-token route remains enabled with a per-IP rate limit. Configure the trusted proxy hop count so Express sees client addresses. The web service stores the bearer token in an httpOnly, same-site cookie; in production it also sets `Secure`.

### Environment variables

Set these on the API service (names only; do not commit secrets):

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `PORT` | Port supplied by the host |
| `ENFORCE_HOURS` | Controls whether listed opening hours are enforced |
| `AUTH_TOKEN_TTL_MS` | Bearer token lifetime in milliseconds |
| `ORDER_EVENT_POLL_INTERVAL_MS` | Server-side interval for computing SSE order status updates |
| `ORDER_ACCEPTED_AFTER_MS` | Order status timing threshold |
| `ORDER_PREPARING_AFTER_MS` | Order status timing threshold |
| `ORDER_OUT_FOR_DELIVERY_AFTER_MS` | Order status timing threshold |
| `ORDER_DELIVERED_AFTER_MS` | Order status timing threshold |
| `EVAL_TOKEN_RATE_LIMIT` | Maximum eval-token requests per IP in a window |
| `EVAL_TOKEN_RATE_WINDOW_MS` | Eval-token rate-limit window in milliseconds |
| `TRUST_PROXY_HOPS` | Trusted reverse-proxy hop count used to resolve client IP for rate limiting |

Set these on the web service:

| Variable | Purpose |
|---|---|
| `TWIGGY_API_URL` | Base URL of the API service |
| `TWIGGY_MCP_URL` | API Streamable HTTP endpoint |
| `GENIE_PROVIDER` | Selects the model provider |
| `GENIE_MODEL` | Model name accepted by the selected provider |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Required when using the Google provider |
| `GROQ_API_KEY` | Required when using the Groq provider |
| `PORT` | Port supplied by the web host |
| `NODE_ENV` | Runtime mode; production mode enables the cookie `Secure` flag |

For the eval runner only, `EVAL_API_URL` and `EVAL_WEB_URL` can override the API and web base URLs.

## Known limits

- Dessert and other family requests are resolved in code, but unusual phrasings can still reach the model.
- Free-tier model quotas limit how often the full eval suite can be run per day. Use `--resume` to continue after a quota stop.
- Free hosting sleeps when idle, so the first API request may be slow.
- A monitor pings `/health` every five minutes.
- The API's per-IP eval-token rate limit is held in process memory, so separate API instances maintain separate counters.
- Opening-hours checks are disabled unless configured; restaurants marked `is_open: false` remain blocked.
- Order progress is a time-derived simulator, not an external delivery-provider integration.
- Voice recognition depends on browser support and permissions. Speech is handled by the browser; only recognized text is sent to the app.
- Eval cost is estimated from configured token rates, not provider billing data.

Read [ARCHITECTURE.md](./ARCHITECTURE.md) for service boundaries, confirmation flow, safety enforcement, status simulation, and known assumptions.
