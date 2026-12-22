import { z } from "zod";

const requestSchema = z.object({
  chatId: z.string().uuid(),
  text: z.string().trim().min(1).max(10_000),
}).strict();

export type ParsedChatRequest = {
  chatId: string;
  text: string;
};

export type ChatRequestResult =
  | { success: true; request: ParsedChatRequest }
  | { success: false; reason: string };

export function parseChatRequest(body: unknown): ChatRequestResult {
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    const issueCodes = [...new Set(parsed.error.issues.map((issue) => issue.code))];
    return {
      success: false,
      reason: `Invalid chat request fields (${issueCodes.join(", ")}).`,
    };
  }
  return { success: true, request: parsed.data };
}
