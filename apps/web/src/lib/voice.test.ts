import { describe, expect, it } from "vitest";
import {
  approvalInputAction,
  hasBrowserSpeechRecognition,
  textForSpeech,
  transcriptFromSpeech,
  voiceApprovalGuidance,
} from "./voice";

describe("browser voice helpers", () => {
  it("combines final and interim transcript segments for editable input", () => {
    expect(transcriptFromSpeech({ results: [
      { 0: { transcript: "mujhe paneer" }, isFinal: true },
      { 0: { transcript: "chahiye" }, isFinal: false },
    ] })).toBe("mujhe paneer chahiye");
  });

  it("routes spoken approvals locally while typed approvals and spoken refusals retain their paths", () => {
    for (const approval of ["yes", "haan", "place order", "confirm"]) {
      expect(approvalInputAction(approval, true, true)).toBe("spoken_approval");
    }
    expect(approvalInputAction("yes", false, true)).toBe("typed_approval");
    expect(approvalInputAction("हाँ कर दो", false, true)).toBe("typed_approval");
    expect(approvalInputAction("हाँ कर दो", true, true)).toBe("spoken_approval");
    expect(approvalInputAction("नहीं रहने दो", true, true)).toBe("cancel_preview");
    expect(approvalInputAction("हाँ लेकिन नहीं", true, true)).toBe("cancel_preview");
    expect(approvalInputAction("haan lekin nahi", true, true)).toBe("cancel_preview");
    expect(approvalInputAction("cancel", true, true)).toBe("cancel_preview");
    expect(approvalInputAction("order paneer under 300", true, false)).toBe("chat");
  });

  it("gives local approval guidance without a model request and includes the preview total", () => {
    expect(voiceApprovalGuidance("yes", 286, false)).toEqual({
      displayText: "To place this order, tap the Yes, place order button.",
      spokenText: "Your total is 286 rupees. Tap Yes, place order to confirm.",
      needsCartOffer: false,
    });
    expect(voiceApprovalGuidance("haan", 286, true)).toMatchObject({
      displayText: expect.stringContaining("button tap karein"),
      spokenText: expect.stringContaining("286 rupaye"),
      needsCartOffer: false,
    });
    expect(voiceApprovalGuidance("confirm", null, false)).toEqual({
      displayText: "There isn't an active order preview. I can show your cart.",
      spokenText: "There isn't an active order preview. I can show your cart.",
      needsCartOffer: true,
    });
    expect(voiceApprovalGuidance("cancel", 286, false)).toBeNull();
  });

  it("detects browsers without speech recognition while keeping browser variants supported", () => {
    expect(hasBrowserSpeechRecognition(undefined)).toBe(false);
    expect(hasBrowserSpeechRecognition({})).toBe(false);
    expect(hasBrowserSpeechRecognition({ SpeechRecognition: function SpeechRecognition() {} })).toBe(true);
    expect(hasBrowserSpeechRecognition({ webkitSpeechRecognition: function WebkitSpeechRecognition() {} })).toBe(true);
  });

  it("gives Devanagari guidance for spoken Hindi approval", () => {
    expect(voiceApprovalGuidance("हाँ कर दो", 286, "hindi")).toMatchObject({
      displayText: expect.stringContaining("बटन दबाएँ"),
      spokenText: expect.stringContaining("286 रुपये"),
    });
  });

  it("shortens long numbered replies and never reads IDs or tokens", () => {
    const spoken = textForSpeech([
      "Choose an option:",
      "1. Dal Makhani — Place One, ₹200 (dish D0406)",
      "2. Kadai Paneer — Place Two, ₹250 (dish D0407)",
      "3. Chole — Place Three, ₹280 (dish D0410)",
      "4. Rice — Place Four, ₹100 (dish D0404)",
      "Preview total: ₹730, confirmation id: abc-secret",
      "Order ID: 12345678-1234-4234-8234-123456789abc",
    ].join("\n"));
    expect(spoken).toContain("Dal Makhani");
    expect(spoken).toContain("Kadai Paneer");
    expect(spoken).toContain("Chole");
    expect(spoken).toContain("₹730");
    expect(spoken).not.toContain("Rice —");
    expect(spoken).not.toContain("D0406");
    expect(spoken).not.toContain("abc-secret");
    expect(spoken).not.toContain("12345678");
  });

  it("shortens long markdown tables to three dishes plus the preview total", () => {
    const spoken = textForSpeech([
      "Options:",
      "| # | Dish | Restaurant | Price |",
      "|---|---|---|---|",
      "| 1 | Dal Makhani (dish D0406) | Place One | ₹200 |",
      "| 2 | Kadai Paneer | Place Two | ₹250 |",
      "| 3 | Chole | Place Three | ₹280 |",
      "| 4 | Rice | Place Four | ₹100 |",
      "Preview total: ₹730",
    ].join("\n"));
    expect(spoken).toContain("Dal Makhani");
    expect(spoken).toContain("Kadai Paneer");
    expect(spoken).toContain("Chole");
    expect(spoken).toContain("₹730");
    expect(spoken).not.toContain("Rice");
    expect(spoken).not.toContain("D0406");
  });
});
