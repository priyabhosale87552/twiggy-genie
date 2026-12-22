import { forwardUserApiRequest } from "@/server/forward-user-api";

export const runtime = "nodejs";

export function GET(): Promise<Response> {
  return forwardUserApiRequest("/api/chats", "GET");
}

export function POST(): Promise<Response> {
  return forwardUserApiRequest("/api/chats", "POST");
}
