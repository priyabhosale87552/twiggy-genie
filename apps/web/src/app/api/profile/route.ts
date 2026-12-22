import { forwardProfileRequest } from "@/lib/auth-route";

export async function GET(request: Request) {
  return forwardProfileRequest(request, "GET");
}

export async function PUT(request: Request) {
  return forwardProfileRequest(request, "PUT");
}
