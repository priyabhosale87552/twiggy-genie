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