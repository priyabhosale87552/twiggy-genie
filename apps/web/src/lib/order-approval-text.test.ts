import { describe, expect, it } from "vitest";
import { isExplicitOrderApproval, isExplicitOrderRefusal } from "./order-approval-text";

describe("explicit order approval text", () => {
  it.each(["yes", "confirm", "Yes, place order!", "confirm order."])(
    "recognizes %s as a clear approval",
    (message) => {
      expect(isExplicitOrderApproval(message)).toBe(true);
    },
  );

  it("does not mistake an unrelated request for approval", () => {
    expect(isExplicitOrderApproval("Yes, what is the delivery time?")).toBe(false);
  });

  it.each(["haan", "ha", "haa", "theek hai", "kar do", "haan kar do", "place kar do"])(
    "recognizes clear Hinglish approval %s",
    (message) => expect(isExplicitOrderApproval(message)).toBe(true),
  );

  it.each(["nahi rehne do", "mat karo", "ruko", "cancel", "baad mein", "haan lekin nahi"])(
    "recognizes Hinglish refusal %s and never approves it",
    (message) => {
      expect(isExplicitOrderRefusal(message)).toBe(true);
      expect(isExplicitOrderApproval(message)).toBe(false);
    },
  );

  it("recognizes Hindi approval, and never approves a Hindi sentence with negation", () => {
    expect(isExplicitOrderApproval("हाँ कर दो")).toBe(true);
    for (const message of ["नहीं रहने दो", "हाँ लेकिन नहीं"]) {
      expect(isExplicitOrderRefusal(message)).toBe(true);
      expect(isExplicitOrderApproval(message)).toBe(false);
    }
  });

  it.each(["no", "don't", "not now", "yes but no"])(
    "keeps English refusal %s from approving",
    (message) => {
      expect(isExplicitOrderRefusal(message)).toBe(true);
      expect(isExplicitOrderApproval(message)).toBe(false);
    },
  );

  it.each(["maybe", "do you think so?", "haan, explain the price"])(
    "does not approve unclear response %s",
    (message) => expect(isExplicitOrderApproval(message)).toBe(false),
  );
});
