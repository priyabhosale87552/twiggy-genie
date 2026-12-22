import { forwardUserApiRequest } from "@/server/forward-user-api";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  context: { params: Promise<{ chatId: string }> },
): Promise<Response> {
  const { chatId } = await context.params;
  return forwardUserApiRequest(
    `/api/chats/${encodeURIComponent(chatId)}/messages`,
    "GET",
  );
}
