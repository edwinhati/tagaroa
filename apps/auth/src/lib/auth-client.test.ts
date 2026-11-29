import { afterAll, describe, expect, test } from "bun:test";

import { postSignInTarget } from "./auth-client";

const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

afterAll(() => {
  if (previousWindow)
    Object.defineProperty(globalThis, "window", previousWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

describe("postSignInTarget", () => {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { origin: "http://localhost:5173" } },
  });
  process.env.VITE_TRUSTED_REDIRECT_ORIGINS =
    "http://localhost:3002, http://localhost:3003";
  // Set here rather than inherited from .env, so the fallback these tests assert
  // is the one they configured and not whatever this machine's door points at.
  process.env.VITE_POST_SIGNIN_URL = "http://localhost:3000";

  test("accepts same-origin redirects", () => {
    expect(postSignInTarget("/workspace")).toBe(
      "http://localhost:5173/workspace",
    );
  });

  test("accepts a redirect to another workspace app", () => {
    expect(postSignInTarget("http://localhost:3003/inbox")).toBe(
      "http://localhost:3003/inbox",
    );
  });

  test("falls back to the workspace for missing, untrusted, or invalid redirects", () => {
    expect(postSignInTarget()).toBe("http://localhost:3000");
    expect(postSignInTarget("https://example.com/workspace")).toBe(
      "http://localhost:3000",
    );
    expect(postSignInTarget("http://[")).toBe("http://localhost:3000");
  });

  test("a scheme-less allowlist entry trusts nothing, not every opaque origin", () => {
    // `new URL("localhost:3002").origin` is "null", as is a `javascript:` URL's.
    const configured = process.env.VITE_TRUSTED_REDIRECT_ORIGINS;
    process.env.VITE_TRUSTED_REDIRECT_ORIGINS = "localhost:3002";
    try {
      expect(postSignInTarget("javascript:alert(document.cookie)")).toBe(
        "http://localhost:3000",
      );
      expect(postSignInTarget("data:text/html,<script>1</script>")).toBe(
        "http://localhost:3000",
      );
    } finally {
      process.env.VITE_TRUSTED_REDIRECT_ORIGINS = configured;
    }
  });

  test("a scheme-less post-sign-in URL trusts no opaque origin either", () => {
    const configured = process.env.VITE_POST_SIGNIN_URL;
    process.env.VITE_POST_SIGNIN_URL = "localhost:3000";
    try {
      expect(postSignInTarget("javascript:alert(1)")).toBe("localhost:3000");
    } finally {
      process.env.VITE_POST_SIGNIN_URL = configured;
    }
  });

  test("only http and https targets are followed, even on a trusted origin", () => {
    // A blob: URL reports the origin of the page that made it.
    expect(postSignInTarget("blob:http://localhost:5173/x")).toBe(
      "http://localhost:3000",
    );
  });
});
