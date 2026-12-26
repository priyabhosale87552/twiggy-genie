export interface MergeableChatMessage {
  id: string;
  role: string;
  parts: readonly { type: string; text?: string }[];
}

function textOf(message: MergeableChatMessage): string {
  return message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("\n");
}

/** Merge a history refresh without dropping messages already shown by the client. */
export function mergeVisibleChatMessages<T extends MergeableChatMessage>(
  visible: readonly T[],
  history: readonly T[],
): T[] {
  const merged = [...history];
  for (const message of visible) {
    const sameId = merged.findIndex((candidate) => candidate.id === message.id);
    const sameSavedAssistant = message.role === "assistant"
      ? merged.findIndex((candidate) =>
        candidate.role === "assistant" && textOf(candidate) === textOf(message) && textOf(message).length > 0,
      )
      : -1;
    const existingIndex = sameId >= 0 ? sameId : sameSavedAssistant;
    if (existingIndex >= 0) merged[existingIndex] = message;
    else merged.push(message);
  }
  return merged;
}
