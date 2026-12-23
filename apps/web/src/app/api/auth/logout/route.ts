import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { TOKEN_COOKIE } from "../../../../lib/auth-route";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<NextResponse> {
  const token = (await cookies()).get(TOKEN_COOKIE)?.value;
  if (token) {
    const apiUrl = process.env.TWIGGY_API_URL ?? "http://127.0.0.1:3000";
    const upstream = await fetch(`${apiUrl}/api/auth/logout`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (!upstream.ok && upstream.status !== 401) {
      return NextResponse.json(
        { error: "Logout could not revoke this session. Please try again." },
        { status: 502 },
      );
    }
  }

  const response = NextResponse.redirect(new URL("/login", request.url), 303);
  response.cookies.set(TOKEN_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return response;
}
