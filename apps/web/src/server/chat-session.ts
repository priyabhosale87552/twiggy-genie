import { createHash } from "node:crypto";

export function approvalSessionKey(token: string, chatId: string): string {
  return createHash("sha256")
    .update(token)
    .update("\0")
    .update(chatId)
    .digest("hex");
}
