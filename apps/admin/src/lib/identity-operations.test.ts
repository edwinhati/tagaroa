import { expect, test } from "bun:test";

import { type AttentionKind } from "@repo/contracts/identity";

import { type AuthEvent } from "./directory";
import { eventAction, isVisibleAttention } from "./identity-operations";

// The membership, creation and passkey events core writes
// (servers/core/src/modules/auth/audit-events.ts, auth-management.controller.ts).
// A missing label falls back to the raw type, e.g. "user team added".
test.each([
  ["subsidiary.created", "Created a subsidiary"],
  ["team.created", "Created a team"],
  ["user.subsidiary.added", "Added subsidiary membership"],
  ["user.team.added", "Added team membership"],
  ["user.team.removed", "Removed team membership"],
  ["user.passkey.added", "Added a passkey for"],
  ["user.passkey.removed", "Removed a passkey for"],
])("%s reads as a sentence", (type, phrase) => {
  expect(eventAction({ type } as AuthEvent)).toBe(phrase);
});

test("an unknown type still reads as words", () => {
  expect(eventAction({ type: "user.thing.done" } as AuthEvent)).toBe(
    "user thing done",
  );
});

test("only the kinds with copy are shown, and an inherited key is none", () => {
  expect(isVisibleAttention("no-team")).toBe(true);
  expect(isVisibleAttention("unverified-email")).toBe(true);
  // The temporary password has its own panel.
  expect(isVisibleAttention("temporary-password")).toBe(false);
  for (const inherited of ["constructor", "toString", "__proto__"])
    expect(isVisibleAttention(inherited as AttentionKind)).toBe(false);
});
