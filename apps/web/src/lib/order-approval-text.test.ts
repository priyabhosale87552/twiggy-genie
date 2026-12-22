import { describe, expect, it } from "vitest";
import { isExplicitOrderApproval } from "./order-approval-text";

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
});
