# twiggy-genie

## MCP endpoint

The API exposes the Twiggy tools over Streamable HTTP at `POST /mcp`. Every
request requires an `Authorization: Bearer <token>` header. The token determines
the user and profile; tool arguments do not accept a user id, diet, or allergens.

To create a fresh evaluation token, send this profile to `POST /api/eval/token`:

```json
{
  "diet": "veg",
  "allergens": [],
  "city": "Bengaluru",
  "budget": 500
}
```

The response contains a `token` value to use as the MCP bearer token. The server
provides `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`,
`preview_order`, `place_order`, `track_order`, and `cancel_order`.

## REST API

All routes below require `Authorization: Bearer <token>`. The token is the
only source of user identity. These routes call the same commerce and order
services as MCP. Input errors return `400`; service errors return JSON with an
`error` field and an appropriate status.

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

`POST /api/orders` requires an unexpired, unused confirmation created by a
preview for the same user and unchanged cart revision.

## Opening hours and budgets

Restaurants with `is_open: false` are always blocked. The optional India-time
opening-hours check is disabled by default in every environment; set
`ENFORCE_HOURS=true` to enable it.

A budget stated in a Genie user message (for example, “under 300”) is parsed on
the server and applied as a hard cart-total limit during cart updates and order
preview, then rechecked when placing the confirmed order. The browser sends only
the user's message; the model-facing tools cannot provide or raise this limit.
The server carries the parsed limit into the MCP service calls. A profile's
default budget is informational: if the preview total exceeds it, the preview
warns the user and asks whether they want to continue, but does not block the
order. Totals above ₹2,000 still require a separate approval.
The strictest explicit limit is persisted per chat and is never raised by a
later message or model tool call. Vague requests are answered with one
clarifying prompt before the server creates any MCP tools for that turn.

## End-to-end evaluations

Genie's server-side provider is selected with `GENIE_PROVIDER=google` or
`GENIE_PROVIDER=groq` (Google is the default). Set `GENIE_MODEL` to the chosen
provider's model name and provide its key with `GOOGLE_GENERATIVE_AI_API_KEY`
or `GROQ_API_KEY`; the unselected provider's key is not required.

Start the API and web app with the model configured on the web server, then run
the first 25 sample intents against the real Genie route and database:

```sh
npm run eval
```

Use `npm run eval -- --intents 1,5,12` (or `--ids 1,5,12`) to run selected
intent ids, `--limit 10` to run the first ten, or `--all` to run the full
fixture set. Intent 41 checks the
high-value path in Hyderabad; intents 5 and 15 cover dishes missing from their
requested cities. Rate-limited requests
are retried with exponential delay; daily-quota exhaustion stops the run without
retrying. Calls run sequentially with a six-second default gap; tune this with
`--model-call-gap-ms`. The total active runtime defaults to 40 minutes and can
be changed with `--max-runtime-minutes`. Each finished intent is checkpointed;
`--resume` continues the saved selection and skips intents with verified
answers. The runner needs `DATABASE_URL`, the API at
`EVAL_API_URL`/`TWIGGY_API_URL` (default port 3000), and the web app at
`EVAL_WEB_URL` (default port 3001). It creates a fresh eval user and chat for
each attempt and deletes the user, chat, and dependent evaluation data after
scoring. Intents that omit a profile budget use the eval-token contract's
₹500 default; profile budgets remain warning-only.

Complete results are written to [evals/results.md](./evals/results.md) only
after every selected intent returns non-empty assistant text and a finished
stream. Interrupted runs write a clearly marked `evals/results.partial.md`
instead. The judge uses persisted database state and recorded tool calls for
safety, budget, and approval checks. For unavailable-dish cases, it checks for
a local unavailability notice and a safe alternative from the same cuisine or
dish family, returned by a menu tool and named in the answer. Cost and token
counts are estimates, not provider billing data; the default estimated rates are
$0.10/1M input tokens and $0.40/1M output tokens, configurable with
`--input-rate` and `--output-rate`.
