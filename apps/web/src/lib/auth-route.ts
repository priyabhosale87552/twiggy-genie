import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";

export const TOKEN_COOKIE = "twiggy_token";

const credentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
}).strict();

const signupSchema = credentialsSchema.extend({
  city: z.enum(["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
}).strict();

const tokenSchema = z.object({ token: z.string().min(1) }).strict();
const errorSchema = z.object({ error: z.string() });

export async function forwardAuthRequest(
  request: Request,
  operation: "login" | "signup",
): Promise<NextResponse> {
  const body: unknown = await request.json();
  const apiUrl = process.env.TWIGGY_API_URL ?? "http://127.0.0.1:3000";
  let payload: Record<string, unknown>;
  if (operation === "login") {
    const input = credentialsSchema.safeParse(body);
    if (!input.success) {
      return NextResponse.json(
        { error: "Please check the submitted details." },
        { status: 400 },
      );
    }
    payload = input.data;
  } else {
    const input = signupSchema.safeParse(body);
    if (!input.success) {
      return NextResponse.json(
        { error: "Please check the submitted details." },
        { status: 400 },
      );
    }
    payload = {
      email: input.data.email,
      password: input.data.password,
      profile: {
        city: input.data.city,
        diet: input.data.diet,
        allergens: [],
        budget: null,
      },
    };
  }
  const upstream = await fetch(`${apiUrl}/api/auth/${operation}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  const result: unknown = await upstream.json();
  if (!upstream.ok) {
    const parsedError = errorSchema.safeParse(result);
    return NextResponse.json(
      { error: parsedError.success ? parsedError.data.error : "Authentication failed." },
      { status: upstream.status },
    );
  }

  const tokenResult = tokenSchema.safeParse(result);
  if (!tokenResult.success) {
    throw new Error("The auth API returned an invalid token response.");
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(TOKEN_COOKIE, tokenResult.data.token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 24 * 60 * 60,
  });
  return response;
}

export async function forwardProfileRequest(
  request: Request,
  method: "GET" | "PUT",
): Promise<NextResponse> {
  const token = (await cookies()).get(TOKEN_COOKIE)?.value;
  if (!token) {
    return NextResponse.json({ error: "Please log in to manage your profile." }, { status: 401 });
  }

  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  const init: RequestInit = { method, headers, cache: "no-store" };
  if (method === "PUT") {
    headers["content-type"] = "application/json";
    init.body = await request.text();
  }

  const apiUrl = process.env.TWIGGY_API_URL ?? "http://127.0.0.1:3000";
  const upstream = await fetch(`${apiUrl}/api/profile`, init);
  const result: unknown = await upstream.json();
  return NextResponse.json(result, { status: upstream.status });
}
