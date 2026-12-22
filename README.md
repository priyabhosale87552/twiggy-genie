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