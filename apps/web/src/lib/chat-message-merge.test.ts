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

  it("deduplicates optimistic and saved user messages with different ids while preserving repeat order", () => {
    const visible = [
      { id: "live-1", role: "user", parts: [{ type: "text", text: "Hi" }] },
      { id: "live-2", role: "assistant", parts: [{ type: "text", text: "Hello!" }] },
      { id: "live-3", role: "user", parts: [{ type: "text", text: "Hi" }] },
    ];
    const history = [
      { id: "saved-1", role: "user", parts: [{ type: "text", text: "Hi" }] },
      { id: "saved-2", role: "assistant", parts: [{ type: "text", text: "Hello!" }] },
      { id: "saved-3", role: "user", parts: [{ type: "text", text: "Hi" }] },
    ];

    expect(mergeVisibleChatMessages(visible, history)).toEqual(visible);
    expect(mergeVisibleChatMessages(visible, history).map((message) => message.id))
      .toEqual(["live-1", "live-2", "live-3"]);
  });
});
