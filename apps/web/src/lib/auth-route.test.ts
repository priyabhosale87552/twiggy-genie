import { afterEach, describe, expect, it, vi } from "vitest";
import { forwardAuthRequest } from "./auth-route";

describe("production auth cookie settings", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("sets secure and httpOnly flags in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("TWIGGY_API_URL", "http://api.test");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(
      JSON.stringify({ token: "opaque-token" }),
      { status: 200, headers: { "content-type": "application/json" } },
    ));
    const response = await forwardAuthRequest(new Request("http://web.test/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "person@example.com", password: "a-long-password" }),
    }), "login");

    expect(response.status).toBe(200);
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=lax");
  });
});
