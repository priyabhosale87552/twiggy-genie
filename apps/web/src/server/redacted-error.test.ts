import { describe, expect, it } from "vitest";
import { redactErrorMessage } from "./redacted-error";

describe("redacted server errors", () => {
  it("preserves diagnostic details while removing supplied and recognizable credentials", () => {
    const apiKey = "fake-google-key-1234567890";
    const token = "opaque-user-token";
    const error = new Error(
      `Gemini returned 401 for ${apiKey}; Bearer ${token}; https://host.test/path?key=${apiKey}`,
    );

    const result = redactErrorMessage(error, [apiKey, token]);

    expect(result).toContain("Error: Gemini returned 401");
    expect(result).toContain("redacted-error.test.ts");
    expect(result).not.toContain(apiKey);
    expect(result).not.toContain(token);
    expect(result).not.toContain("Bearer opaque-user-token");
    expect(result).toContain("key=[REDACTED]");
  });

  it("keeps long alphabetic error names readable while redacting key-shaped values", () => {
    const result = redactErrorMessage(new Error("InvalidPromptConfiguration; credential ABCDEFGHIJKLMNOPQRST1234"));

    expect(result).toContain("InvalidPromptConfiguration");
    expect(result).toContain("credential [REDACTED_API_KEY]");
  });
});
