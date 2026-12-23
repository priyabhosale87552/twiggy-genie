import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { TOKEN_COOKIE } from "@/lib/auth-route";

export async function forwardUserApiRequest(
  path: string,
  method: "GET" | "POST" | "DELETE",
): Promise<NextResponse> {
  const token = (await cookies()).get(TOKEN_COOKIE)?.value;
  if (!token) {
    return NextResponse.json({ error: "Please log in to continue." }, { status: 401 });
  }

  const apiUrl = process.env.TWIGGY_API_URL ?? "http://127.0.0.1:3000";
  const upstream = await fetch(`${apiUrl}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  const result: unknown = await upstream.json();
  return NextResponse.json(result, {
    status: upstream.status,
    headers: { "cache-control": "no-store" },
  });
}
