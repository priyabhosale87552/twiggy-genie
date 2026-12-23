import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ token: "logout-test-token" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: mocks.token }) }),
}));

import { POST } from "./route.js";

describe("POST /api/auth/logout", () => {
  it("revokes the bearer token upstream, clears the cookie, and redirects to login", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
    try {
      const response = await POST(new Request("http://twiggy.test/api/auth/logout", { method: "POST" }));
      expect(fetchMock).toHaveBeenCalledWith(
        "http://127.0.0.1:3000/api/auth/logout",
        expect.objectContaining({
          method: "POST",
          headers: { authorization: "Bearer logout-test-token" },
        }),
      );
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe("http://twiggy.test/login");
      expect(response.headers.get("set-cookie")).toContain("twiggy_token=");
      expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    } finally {
      fetchMock.mockRestore();
    }
  });
});
