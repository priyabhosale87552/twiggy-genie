import { describe, expect, it } from "vitest";
import { getApprovalLedger } from "./approval-ledger.js";
import { approvalSessionKey } from "./chat-session";

describe("chat-scoped approval storage", () => {
  it("isolates pending previews by authenticated user and chat session", () => {
    const userAChat1 = getApprovalLedger(approvalSessionKey("token-a", "chat-1"));
    const userAChat2 = getApprovalLedger(approvalSessionKey("token-a", "chat-2"));
    const userBChat1 = getApprovalLedger(approvalSessionKey("token-b", "chat-1"));
    userAChat1.recordPreview("confirmation-1", 900);

    expect(userAChat1.getPendingPreview()?.confirmationId).toBe("confirmation-1");
    expect(userAChat2.getPendingPreview()).toBeNull();
    expect(userBChat1.getPendingPreview()).toBeNull();
  });
});
