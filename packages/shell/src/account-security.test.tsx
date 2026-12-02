import { expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { SettingsRetry } from "./account-security";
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
