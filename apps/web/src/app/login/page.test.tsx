import { describe, expect, it } from "vitest";
import LoginPage from "./page.js";

describe("login page", () => {
  it("loads the login form", () => {
    const page = LoginPage();
    expect(page.type).toBe("main");
    const children = page.props.children as Array<{ type?: string; props?: { children?: string } }>;
    expect(children.some((child) => child.type === "h1" && child.props?.children === "Log in"))
      .toBe(true);
  });
});
