import { describe, expect, it } from "vitest";
import { mergeVisibleChatMessages } from "./chat-message-merge";

describe("history refresh message merge", () => {
  it("keeps a client-visible assistant reply when the refetch is still behind", () => {
    const visible = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "order kadai paneer" }] },
      { id: "a-live", role: "assistant", parts: [{ type: "text", text: "Kadai Paneer is available." }] },
    ];
    const staleHistory = [visible[0]!];

    expect(mergeVisibleChatMessages(visible, staleHistory)).toEqual(visible);
  });

  it("does not duplicate a streamed reply already included in persisted history", () => {
    const visible = [
      { id: "a-live", role: "assistant", parts: [{ type: "text", text: "Kadai Paneer is available." }] },
    ];
    const saved = [
      { id: "a-saved", role: "assistant", parts: [{ type: "text", text: "Kadai Paneer is available." }] },
    ];

    expect(mergeVisibleChatMessages(visible, saved)).toEqual(visible);
  });
});
