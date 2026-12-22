import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { TOKEN_COOKIE } from "@/lib/auth-route";
import { createAuthenticatedMcpClient } from "@/server/mcp-client";

export const runtime = "nodejs";

const cartSchema = z.object({
  cart: z.object({
    restaurantId: z.string().nullable(),
    items: z.array(z.object({
      dishId: z.string(),
      name: z.string(),
      quantity: z.number(),
      unitPrice: z.number(),
      subtotal: z.number(),
    }).strict()),
    total: z.number(),
  }).strict(),
}).strict();

export async function GET(): Promise<Response> {
  const token = (await cookies()).get(TOKEN_COOKIE)?.value;
  if (!token) {
    return NextResponse.json({ error: "Please log in to view your cart." }, { status: 401 });
  }

  const { client, transport } = createAuthenticatedMcpClient(token);
  try {
    await client.connect(transport);
    const result = await client.callTool({ name: "view_cart", arguments: {} });
    if (result.isError) {
      return NextResponse.json({ error: "Could not load your cart." }, { status: 502 });
    }
    const cart = cartSchema.safeParse(result.structuredContent);
    if (!cart.success) {
      throw new Error("The MCP server returned an invalid cart response.");
    }
    return NextResponse.json(cart.data.cart, {
      headers: { "cache-control": "no-store" },
    });
  } finally {
    await client.close();
  }
}
