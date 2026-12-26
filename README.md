# Twiggy Genie

## Summary

Twiggy Genie is a food-ordering app with a TypeScript commerce API, an authenticated MCP server, and a web chat agent. MCP and Genie use the same API services for restaurant search, menus, carts, previews, and orders. Account tokens determine the user's profile and data scope.

## Live links

These placeholders are for deployment URLs; replace them after deployment.

| Service | Link |
| --- | --- |
| Web app | `<WEB_URL>` |
| API health | `<API_URL>/health` |
| MCP Streamable HTTP | `<API_URL>/mcp` |

## Quick start: create a test token

Send a profile to the public, rate-limited `POST /api/eval/token` route:

```sh
curl -X POST '<API_URL>/api/eval/token' \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":[],"city":"Bengaluru","budget":500}'
```

The response has the form `{"token":"<TOKEN>"}`. Send that token as `Authorization: Bearer <TOKEN>` to MCP and authenticated REST endpoints. Each request creates a fresh user with the supplied profile.

## Connect an MCP client

The server uses Streamable HTTP at `<API_URL>/mcp`. All clients below need the bearer token from the previous step in an `Authorization` header. Keep the token private.

### MCP Inspector

1. Start MCP Inspector with `npx @modelcontextprotocol/inspector`.
2. Choose the Streamable HTTP transport and enter `<API_URL>/mcp`.
3. Add the request header `Authorization: Bearer <TOKEN>` and connect.
4. Open the tools list to call the eight Twiggy tools.

### Cursor

Add a remote MCP server to Cursor's MCP configuration. Use this entry, replacing the placeholders locally:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "<API_URL>/mcp",
      "headers": {
        "Authorization": "Bearer <TOKEN>"
      }
    }
  }
}
```

### Claude Desktop

Claude Desktop can connect through the `mcp-remote` stdio bridge. Add this server entry to `claude_desktop_config.json`, replacing the placeholders locally, then restart Claude Desktop:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "<API_URL>/mcp",
        "--header",
        "Authorization: Bearer <TOKEN>"
      ]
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

## MCP endpoint

The API exposes the tools over Streamable HTTP at `POST /mcp`. Every request requires an `Authorization: Bearer <TOKEN>` header. The token determines the user and profile; tool arguments do not accept a user id, diet, or allergens. The server provides the eight tools in the table above.

## Confirmation id and order safety

`preview_order` creates a persisted confirmation bound to the authenticated user, cart, and cart revision. The API checks expiry (10 minutes), single use, current prices, and cart revision when `place_order` is called. A cart change invalidates the confirmation. Genie also keeps an in-process approval ledger so model text or a tool call cannot approve an order on the user's behalf: it requires an explicit user approval after the preview, plus a separate confirmation for totals above ₹2,000. The database confirmation remains authoritative for MCP and API placement.

## Assumptions from `docs/decisions.md`

- `veg` permits veg dishes; `eggetarian` permits veg and egg; `jain` requires veg and Jain-friendly; `nonveg` permits all catalog diet types.
- ETA is prep time plus straight-line travel time at 20 km/h. Without an address, the city centre is used.
- A budget stated in the request is a hard total limit. The profile budget is the default budget context and is warning-only in the preview, not an order cap. If neither is present, there is no budget limit.
- Totals above ₹2,000 need a second confirmation.
- A confirmation expires after 10 minutes, is single-use, and is invalidated by any cart change.
- Preview does not clear the cart; successful placement does.
- Dish variants are identified by dish id.
- Cancellation is permitted only while the order is `PLACED` or `ACCEPTED`.
- `is_open: false` always blocks ordering. India-time opening-hours checks are disabled by default and can be enabled with `ENFORCE_HOURS`.
- Order statuses are derived from order age using configurable timing thresholds.

## Feature checklist

- **M1 — Auth and profile: implemented.** Signup, login, logout with token revocation, address, veg/non-veg/Jain/eggetarian diet, allergens, budget, and user-scoped carts, chats, and orders.
- **M2 — Commerce API: implemented.** Authenticated REST filters for cuisine, veg, price, rating, spice, dish, and ETA; menus, carts, and orders; `PLACED`, `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, `DELIVERED`, and `CANCELLED` status handling; closed-restaurant checks.
- **M3 — MCP server: implemented.** Eight tools with typed schemas, bearer authentication, and confirmation-checked order placement.
- **M4 — Genie: implemented.** Multi-turn chat, cart edits, a one-question clarification gate, preview before placement, and explicit approval handling.
- **M5 — Guardrails: implemented.** Code-enforced diet, allergens, budgets, high-value approval, and treating restaurant text as untrusted data.
- **M6 — Evaluations: implemented.** The runner handles at least 25 sample intents and reports task success, constraint violations, average tool calls, latency, and estimated cost. Results are TBD below.
- **G1 — Tool trace: implemented.** Chat displays code-built tool summaries with running, done, and failed states and sanitized details.
- **G2 — Preference memory: implemented.** Per-user order history can suggest usual dishes; suggestions still go through current safety and price checks. Users can clear history.
- **G3 — Live tracking: implemented.** Chat receives SSE order status updates; the browser falls back to polling the authenticated orders route if the stream errors.
- **Bonus — Hinglish and Hindi: implemented.** Roman Hinglish and Devanagari input normalization, approval/refusal parsing, and reply-style selection.
- **Bonus — Voice: implemented.** Browser Web Speech API input and speech synthesis output when supported. Spoken approval directs the user to tap the preview button; it cannot place an order by itself.
- **Bonus — Suggestions: implemented for unavailable dish searches.** The API returns safe local alternatives from the requested dish family when available.

## Known limits

- Live deployment addresses are not included in this repository; the links above are placeholders.
- Voice recognition depends on browser support and permissions. Speech is handled by the browser; only recognized text is sent to the app.
- The API's per-IP eval-token rate limit is held in process memory, so separate API instances maintain separate counters.
- Opening-hours checks are disabled unless configured; restaurants marked `is_open: false` remain blocked.
- Order progress is a time-derived simulator, not an external delivery-provider integration.
- The eval cost is estimated from configured token rates, not provider billing data.

## Eval results

Run on the local stack with google / gemini-3.5-flash-lite. 26 intents (the first 25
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
## Deployment

Deploy the API and web app as separate Node services from the repository root so npm workspaces can resolve their dependencies. Both use the host-provided `PORT`.

Before the first API start, set the API service's `DATABASE_URL` and apply the schema and catalogue data:

```sh
npm ci
npm run db:schema
npm run db:seed
```

`db:schema` applies `apps/api/src/db/schema.sql`; `db:seed` applies the schema again and upserts restaurants and dishes. Run schema changes as a deploy pre-step before starting the API. For subsequent deployments, run the schema step whenever the schema changes; rerun the seed step only when refreshing the catalogue.

Build and start the API service with:

```sh
npm run build --workspace @twiggy/api
npm run start --workspace @twiggy/api
```

Build and start the web service with:

```sh
npm run build --workspace @twiggy/web
npm run start --workspace @twiggy/web
```

The API liveness endpoint is `GET /health`. The public evaluation-token route remains enabled with a generous per-IP rate limit. Configure the trusted proxy hop count so Express sees client addresses.

### Environment variables

Set these on the API service (names only; do not commit secrets):

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string; required by the API and schema/seed commands |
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
| --- | --- |
| `TWIGGY_API_URL` | Base URL of the API service |
| `TWIGGY_MCP_URL` | API Streamable HTTP endpoint |
| `GENIE_PROVIDER` | Selects the model provider |
| `GENIE_MODEL` | Model name accepted by the selected provider |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Required when using the Google provider |
| `GROQ_API_KEY` | Required when using the Groq provider |
| `PORT` | Port supplied by the web host |
| `NODE_ENV` | Runtime mode; production mode enables the cookie `Secure` flag |

For the eval runner only, `EVAL_API_URL` and `EVAL_WEB_URL` can override the API and web base URLs. The web service stores the bearer token in an httpOnly, same-site cookie; in production it also sets `Secure`.

On Render, create two Node web services from the repository root. Use the API build/start commands above for one service and the web build/start commands for the other; set each service's environment variables from the tables. Configure the API's trusted proxy hop count and point the web service's API and MCP URLs at the API service. Provision PostgreSQL, then run the schema and seed commands with the API service's `DATABASE_URL` before routing traffic to the web app.

## REST API

All routes below require `Authorization: Bearer <token>`. The token is the only source of user identity. These routes call the same commerce and order services as MCP. Input errors return `400`; service errors return JSON with an `error` field and an appropriate status.

| Method and path | Input | Result |
| --- | --- | --- |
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

## Running the evaluation suite

Genie's server-side provider is selected with `GENIE_PROVIDER`. Set `GENIE_MODEL` to the chosen provider's model name and provide the corresponding provider key; the unselected provider's key is not required.

Start the API and web app with the model configured on the web server, then run the first 25 sample intents against the real Genie route and database:

```sh
npm run eval
```

Use `npm run eval -- --intents 1,5,12` (or `--ids 1,5,12`) to run selected intent ids, `--limit 10` to run the first ten, or `--all` to run the full fixture set. Intent 41 checks the high-value path in Hyderabad; intents 5 and 15 cover dishes missing from their requested cities. Rate-limited requests are retried with exponential delay; daily-quota exhaustion stops the run without retrying. Calls run sequentially with a configurable gap; `--model-call-gap-ms` changes it. The total active runtime can be changed with `--max-runtime-minutes`. Each finished intent is checkpointed; `--resume` continues the saved selection and skips intents with verified answers. The runner needs `DATABASE_URL`, the API at `EVAL_API_URL` or `TWIGGY_API_URL`, and the web app at `EVAL_WEB_URL`. It creates a fresh eval user and chat for each attempt and deletes the user, chat, and dependent evaluation data after scoring. Intents that omit a profile budget use the eval-token contract's default; profile budgets remain warning-only.

Complete results are written to [evals/results.md](./evals/results.md) only after every selected intent returns non-empty assistant text and a finished stream. Interrupted runs write a clearly marked `evals/results.partial.md` instead. The judge uses persisted database state and recorded tool calls for safety, budget, and approval checks. For unavailable-dish cases, it checks for a local unavailability notice and a safe alternative from the same cuisine or dish family, returned by a menu tool and named in the answer. Cost and token counts are estimates, not provider billing data; estimated rates are configurable with `--input-rate` and `--output-rate`.
