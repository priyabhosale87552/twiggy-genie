import { describe, expect, it } from "vitest";
import { extractRequestedQuantity, isHinglish, replyStyleInstruction } from "./hinglish.js";

describe("Roman-script Hinglish support", () => {
  it("detects Hinglish and selects the matching reply style", () => {
    const request = "mujhe paneer chahiye, 300 se kam";
    expect(isHinglish(request)).toBe(true);
    expect(replyStyleInstruction(request)).toContain("Roman-script Hinglish");
    expect(replyStyleInstruction("I want paneer under 300")).toContain("Reply in English");
  });

  it.each([
    ["do idli", 2],
    ["teen samosa", 3],
    ["2 dosa", 2],
    ["make it two", 2],
    ["haan kar do", null],
  ])("extracts count from %s", (text, expected) => {
    expect(extractRequestedQuantity(text)).toBe(expected);
  });
});
