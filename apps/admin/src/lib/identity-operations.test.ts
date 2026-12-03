import { expect, test } from "bun:test";

import { type AttentionKind } from "@repo/contracts/identity";

import { type AuthEvent } from "./directory";
import {
  eventAction,
  isVisibleAttention,
  matchesEvent,
} from "./identity-operations";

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

test("an event is found by the action its row shows, and by every other part of it", () => {
  const event = {
    actor: "ada@tagaroa.com",
    detail: "Left the company",
    target: "grace@tagaroa.com",
    type: "user.suspended",
  } as AuthEvent;
  for (const query of [
    // The row reads "Suspended access for"; the stored type never says "access".
    "suspended access",
    " SUSPENDED Access ",
    "user.suspended",
    "ada@",
    "grace@",
    "left the",
    "",
    "   ",
  ])
    expect(matchesEvent(event, query)).toBe(true);
  expect(matchesEvent(event, "passkey")).toBe(false);
});

test("an event with no target or detail is not found by the words undefined or null", () => {
  const event = {
    actor: "ada@tagaroa.com",
    detail: null,
    target: undefined,
    type: "user.created",
  } as unknown as AuthEvent;
  expect(matchesEvent(event, "issued an account")).toBe(true);
  expect(matchesEvent(event, "undefined")).toBe(false);
  expect(matchesEvent(event, "null")).toBe(false);
});
