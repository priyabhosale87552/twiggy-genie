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
  const usedVisible = new Set<number>();
  const merged: T[] = [];
  for (const saved of history) {
    let matchIndex = visible.findIndex((candidate, index) =>
      !usedVisible.has(index) && candidate.id === saved.id,
    );
    if (matchIndex < 0) {
      matchIndex = visible.findIndex((candidate, index) =>
        !usedVisible.has(index) && candidate.role === saved.role && textOf(candidate) === textOf(saved),
      );
    }
    if (matchIndex >= 0) {
      usedVisible.add(matchIndex);
      merged.push(visible[matchIndex]!);
    } else {
      merged.push(saved);
    }
  }
  // A stream can be ahead of the persisted history response. Keep those
  // pending items, in their original client order, after the saved prefix.
  visible.forEach((message, index) => {
    if (!usedVisible.has(index)) merged.push(message);
  });
  return merged;
}
