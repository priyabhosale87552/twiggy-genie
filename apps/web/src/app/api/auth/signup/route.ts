import { forwardAuthRequest } from "@/lib/auth-route";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return forwardAuthRequest(request, "signup");
}
