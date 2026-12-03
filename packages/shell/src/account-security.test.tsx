import { expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { addPasskey, SettingsRetry } from "./account-security";
import { AuthCallError } from "./attempt-auth";

const markup = (error: Error) =>
  renderToStaticMarkup(<SettingsRetry error={error} onRetry={() => {}} />);

test("a failed read offers to try again", () => {
  const html = markup(new AuthCallError("Could not read it.", undefined));
  expect(html).toContain("Could not read it.");
  expect(html).toContain("Try again");
  expect(html).not.toContain("Sign in again");
});

test("an old sign-in offers to sign in again, since trying again cannot help", () => {
  const html = markup(
    new AuthCallError("Session is not fresh", "SESSION_NOT_FRESH"),
  );
  expect(html).toContain("Sign in again</button>");
  expect(html).not.toContain("Try again");
  expect(html).not.toContain("Session is not fresh");
});

test("a passkey that gets no answer fails with a sentence, not the browser's words", async () => {
  type Register = NonNullable<Parameters<typeof addPasskey>[1]>;
  const failing = (register: () => Promise<unknown>) =>
    addPasskey("Laptop", register as Register).catch(
      (error: Error) => error.message,
    );
  // The first request rejects; the second comes back as UNKNOWN_ERROR.
  expect(
    await failing(() => Promise.reject(new TypeError("Failed to fetch"))),
  ).toBe("Could not add the passkey. Check your connection and try again.");
  expect(
    await failing(async () => ({
      data: null,
      error: { code: "UNKNOWN_ERROR", message: "Failed to fetch" },
    })),
  ).toBe(
    "Could not add the passkey. Check your connection and that this browser supports passkeys, then try again.",
  );
  expect(
    await failing(async () => ({
      data: null,
      error: { code: "ERROR_CEREMONY_ABORTED", message: "Aborted" },
    })),
  ).toContain("canceled or timed out");
  expect(
    await failing(async () => ({
      data: null,
      error: { message: "Too many." },
    })),
  ).toBe("Too many.");
  expect(
    await failing(async () => ({ data: {}, error: null })),
  ).toBeUndefined();
});
