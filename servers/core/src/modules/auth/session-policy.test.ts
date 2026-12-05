import { expect, test } from "bun:test";

import { ForbiddenException } from "@nestjs/common";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import {
  isFresh,
  isRead,
  operatorOf,
  REFUSALS,
  requireFresh,
  requireOwnSession,
  sessionRefusal,
  temporaryPasswordExpired,
  temporaryPasswordRefusal,
} from "./session-policy";

const refusalOf = (act: () => void) => {
  try {
    act();
  } catch (error) {
    expect(error).toBeInstanceOf(ForbiddenException);
    return (error as ForbiddenException).getResponse();
  }
  return undefined;
};

test("an operator is read from the session, with missing fields closed", () => {
  const operator = operatorOf({
    session: { createdAt: "2026-08-31T11:50:00.000Z", id: "s1" },
    user: { id: "u1", role: "admin", twoFactorEnabled: null },
  } as unknown as UserSession);
  expect(operator).toEqual({
    id: "u1",
    impersonatedBy: null,
    role: "admin",
    sessionCreatedAt: new Date("2026-08-31T11:50:00.000Z"),
    sessionId: "s1",
    // Only `true` counts as enrolled; null is not a second factor.
    twoFactorEnabled: false,
  });
  expect(
    operatorOf({
      session: { createdAt: new Date(0), id: "s2", impersonatedBy: "op" },
      user: { id: "u2", twoFactorEnabled: true },
    } as unknown as UserSession),
  ).toMatchObject({ impersonatedBy: "op", twoFactorEnabled: true });
});

test("a sensitive change needs a sign-in under fifteen minutes old", () => {
  const now = new Date("2026-08-31T12:00:00Z");
  expect(
    refusalOf(() =>
      requireFresh(
        { sessionCreatedAt: new Date("2026-08-31T11:46:00Z") },
        "Sign in again.",
        now,
      ),
    ),
  ).toBeUndefined();
  expect(
    refusalOf(() =>
      requireFresh(
        { sessionCreatedAt: new Date("2026-08-31T11:45:00Z") },
        "Sign in again.",
        now,
      ),
    ),
  ).toEqual({ code: "SESSION_NOT_FRESH", message: "Sign in again." });
});

test("an impersonated session never stands in for the operator", () => {
  expect(refusalOf(() => requireOwnSession({}))).toBeUndefined();
  expect(
    refusalOf(() => requireOwnSession({ impersonatedBy: null })),
  ).toBeUndefined();
  expect(refusalOf(() => requireOwnSession({ impersonatedBy: "op" }))).toEqual(
    REFUSALS.impersonated,
  );
});

test("an issued password is refused as replaceable until it expires", () => {
  expect(temporaryPasswordRefusal(undefined)).toBeUndefined();
  expect(temporaryPasswordRefusal({ mustChangePassword: false })).toBe(
    undefined,
  );
  expect(
    temporaryPasswordRefusal({
      mustChangePassword: true,
      temporaryPasswordExpiresAt: new Date(Date.now() + 60_000),
    }),
  ).toBe(REFUSALS.temporaryPassword);
  expect(
    temporaryPasswordRefusal({
      mustChangePassword: true,
      temporaryPasswordExpiresAt: new Date(Date.now() - 60_000),
    }),
  ).toBe(REFUSALS.temporaryPasswordExpired);
});

test("a sign-in is fresh for fifteen minutes, and never from the future", () => {
  const now = new Date("2026-08-31T12:00:00Z");
  expect(isFresh(new Date("2026-08-31T11:46:00Z"), now)).toBe(true);
  expect(isFresh(new Date("2026-08-31T11:45:00Z"), now)).toBe(false);
  expect(isFresh(new Date("2026-08-31T12:01:00Z"), now)).toBe(false);
  expect(isFresh(undefined, now)).toBe(false);
  expect(isFresh("not a date", now)).toBe(false);
});

test("a temporary password expires only while it still has to be replaced", () => {
  const now = Date.UTC(2026, 10, 5);
  const past = new Date(now - 1);
  expect(
    temporaryPasswordExpired(
      { mustChangePassword: true, temporaryPasswordExpiresAt: past },
      now,
    ),
  ).toBe(true);
  expect(
    temporaryPasswordExpired(
      {
        mustChangePassword: true,
        temporaryPasswordExpiresAt: past.toISOString(),
      },
      now,
    ),
  ).toBe(true);
  for (const user of [
    { mustChangePassword: false, temporaryPasswordExpiresAt: past },
    { mustChangePassword: true, temporaryPasswordExpiresAt: null },
    { mustChangePassword: true, temporaryPasswordExpiresAt: new Date(now + 1) },
    undefined,
  ])
    expect(temporaryPasswordExpired(user, now)).toBe(false);
});

test("a session is refused for its first unfinished step, in the door's order", () => {
  // The door asks for a new password before authenticator setup, so a
  // privileged account on an issued password hears about the password first.
  expect(
    sessionRefusal({
      user: {
        mustChangePassword: true,
        role: "admin",
        twoFactorEnabled: false,
      },
    }),
  ).toBe(REFUSALS.temporaryPassword);
  // An impersonated write is refused for the impersonation only once the
  // target's own account is in order.
  expect(
    sessionRefusal(
      {
        session: { impersonatedBy: "operator" },
        user: { role: "helpdesk", twoFactorEnabled: false },
      },
      "POST",
    ),
  ).toBe(REFUSALS.privilegedTwoFactor);
  expect(
    sessionRefusal(
      {
        session: { impersonatedBy: "operator" },
        user: { role: "helpdesk", twoFactorEnabled: true },
      },
      "POST",
    ),
  ).toBe(REFUSALS.impersonated);
});

test("an impersonated session may read but never write", () => {
  const impersonated = {
    session: { impersonatedBy: "operator" },
    user: { role: "user" },
  };
  // A request with no method is read as a GET, the default `isRead` takes.
  expect(isRead()).toBe(true);
  for (const method of ["GET", "HEAD", "OPTIONS"]) {
    expect(isRead(method)).toBe(true);
    expect(sessionRefusal(impersonated, method)).toBeUndefined();
  }
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    expect(isRead(method)).toBe(false);
    expect(sessionRefusal(impersonated, method)).toBe(REFUSALS.impersonated);
  }
  // Their own session writes freely.
  expect(sessionRefusal({ user: { role: "user" } }, "POST")).toBeUndefined();
});
