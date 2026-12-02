import { expect, test } from "bun:test";

import {
  adminAuditEvent,
  authenticationAuditEvent,
  endedSessionAuditEvent,
} from "./audit-events";

test("describes successful admin writes as durable audit events", () => {
  expect(
    adminAuditEvent(
      "/admin/create-user",
      { email: "person@tagaroa.test" },
      { user: { email: "person@tagaroa.test", id: "person-id" } },
    ),
  ).toEqual({
    detail: "person@tagaroa.test",
    targetUserId: "person-id",
    type: "user.created",
  });
  expect(
    adminAuditEvent(
      "/admin/set-role",
      { role: ["admin", "user"], userId: "person-id" },
      { user: { id: "person-id" } },
    ),
  ).toEqual({
    detail: "admin, user",
    targetUserId: "person-id",
    type: "user.role.updated",
  });
  expect(
    adminAuditEvent(
      "/admin/update-user",
      {
        data: { email: "new@tagaroa.test", name: "New name" },
        userId: "person-id",
      },
      { id: "person-id" },
    ),
  ).toEqual({
    detail: "email, name",
    targetUserId: "person-id",
    type: "user.updated",
  });
  expect(adminAuditEvent("/admin/list-users", {}, [])).toBeUndefined();
  expect(
    adminAuditEvent(
      "/organization/add-member",
      {
        organizationId: "subsidiary-id",
        role: "member",
        teamId: "team-id",
        userId: "person-id",
      },
      { id: "membership-id" },
    ),
  ).toEqual({
    detail: "subsidiary-id:team-id",
    targetUserId: "person-id",
    type: "user.subsidiary.added",
  });
  expect(
    adminAuditEvent(
      "/organization/remove-team-member",
      { teamId: "team-id", userId: "person-id" },
      { message: "Team member removed successfully." },
    ),
  ).toEqual({
    detail: "team-id",
    targetUserId: "person-id",
    type: "user.team.removed",
  });
});

test("describes successful authentication assurance events durably", () => {
  expect(
    authenticationAuditEvent(
      "/sign-in/email",
      { user: { id: "person-id" } },
      undefined,
    ),
  ).toEqual({
    actorId: "person-id",
    targetUserId: "person-id",
    type: "user.signed-in",
  });
  expect(
    authenticationAuditEvent("/two-factor/verify-backup-code", {}, "person-id"),
  ).toEqual({
    actorId: "person-id",
    targetUserId: "person-id",
    type: "user.two-factor.recovery-used",
  });
  expect(
    authenticationAuditEvent("/passkey/verify-registration", {}, "person-id"),
  ).toEqual({
    actorId: "person-id",
    targetUserId: "person-id",
    type: "user.passkey.added",
  });
  expect(
    authenticationAuditEvent("/update-user", { status: true }, "person-id"),
  ).toEqual({
    actorId: "person-id",
    targetUserId: "person-id",
    type: "user.profile.updated",
  });
  expect(
    authenticationAuditEvent(
      "/sign-in/email",
      { twoFactorRedirect: true, user: { id: "person-id" } },
      undefined,
    ),
  ).toBeUndefined();
});

test("subsidiary departure audit uses the removed member's identity, not the request identifier", () => {
  expect(
    adminAuditEvent(
      "/organization/remove-member",
      { memberIdOrEmail: "membership-id" },
      { member: { userId: "employee-id", organizationId: "subsidiary-id" } },
    ),
  ).toEqual({
    targetUserId: "employee-id",
    detail: "subsidiary-id",
    type: "user.subsidiary.removed",
  });
  expect(
    adminAuditEvent(
      "/organization/remove-member",
      { memberIdOrEmail: "membership-id" },
      {},
    ),
  ).toBeUndefined();
});

test("audits subsidiary and team edits made on Better Auth's own routes", () => {
  expect(
    adminAuditEvent(
      "/organization/update",
      { data: { name: "Renamed" }, organizationId: "subsidiary-id" },
      { id: "subsidiary-id", name: "Renamed" },
    ),
  ).toEqual({ detail: "subsidiary-id", type: "subsidiary.updated" });
  expect(
    adminAuditEvent(
      "/organization/update-team",
      { data: { name: "Renamed team" }, teamId: "team-id" },
      { id: "team-id", name: "Renamed team" },
    ),
  ).toEqual({ detail: "team-id", type: "team.updated" });
  expect(
    adminAuditEvent(
      "/organization/remove-team",
      { teamId: "team-id" },
      { message: "Team removed successfully." },
    ),
  ).toEqual({ detail: "team-id", type: "team.removed" });
  expect(adminAuditEvent("/organization/update", {}, null)).toBeUndefined();
});

test("audits the end of impersonation by the operator who started it", () => {
  expect(
    endedSessionAuditEvent("/admin/stop-impersonating", {
      impersonatedBy: "operator-id",
      userId: "person-id",
    }),
  ).toEqual({
    actorId: "operator-id",
    targetUserId: "person-id",
    type: "user.impersonation.ended",
  });
  // Signing out, or a fourth device evicting the oldest, is not an admin act.
  // A revoked session is audited by `IdentityOperationsService.revokeSession`.
  expect(
    endedSessionAuditEvent("/sign-out", { userId: "person-id" }),
  ).toBeUndefined();
});

test("audits access changes on one person under the company's own words", () => {
  const person = { userId: "person-id" };
  // "ban" is Better Auth's word; the trail says what the act means here.
  expect(
    adminAuditEvent(
      "/admin/ban-user",
      { ...person, banReason: "Left the company" },
      { user: { id: "person-id" } },
    ),
  ).toEqual({
    detail: "Left the company",
    targetUserId: "person-id",
    type: "user.suspended",
  });
  expect(adminAuditEvent("/admin/unban-user", person, {})).toEqual({
    targetUserId: "person-id",
    type: "user.restored",
  });
  expect(adminAuditEvent("/admin/revoke-user-sessions", person, {})).toEqual({
    targetUserId: "person-id",
    type: "user.sessions.revoked",
  });
  // The password itself never reaches the trail.
  expect(
    adminAuditEvent(
      "/admin/set-user-password",
      { ...person, newPassword: "temporary-secret" },
      { status: true },
    ),
  ).toEqual({
    targetUserId: "person-id",
    type: "user.temporary-password.issued",
  });
  expect(adminAuditEvent("/admin/impersonate-user", person, {})).toEqual({
    targetUserId: "person-id",
    type: "user.impersonated",
  });
  expect(
    adminAuditEvent(
      "/organization/add-team-member",
      { ...person, teamId: "team-id" },
      {},
    ),
  ).toEqual({
    detail: "team-id",
    targetUserId: "person-id",
    type: "user.team.added",
  });
  // A deleted person cannot stay a foreign-key target: the id moves to detail.
  expect(adminAuditEvent("/admin/remove-user", person, {})).toEqual({
    detail: "person-id",
    type: "user.deleted",
  });
  // Without the person named, there is nobody to attribute the act to.
  for (const path of [
    "/admin/ban-user",
    "/admin/unban-user",
    "/admin/set-user-password",
    "/admin/remove-user",
  ]) {
    expect(adminAuditEvent(path, {}, {})).toBeUndefined();
  }
});

test("audits a person's own factor and session acts against themselves", () => {
  for (const [path, type] of [
    ["/two-factor/verify-totp", "user.two-factor.verified"],
    ["/passkey/delete-passkey", "user.passkey.removed"],
    ["/passkey/verify-authentication", "user.signed-in.passkey"],
    ["/revoke-session", "user.session.revoked"],
    ["/revoke-sessions", "user.sessions.revoked"],
    ["/revoke-other-sessions", "user.other-sessions.revoked"],
  ]) {
    expect(authenticationAuditEvent(path!, {}, "person-id")).toEqual({
      actorId: "person-id",
      targetUserId: "person-id",
      type: type!,
    });
  }
  // A passkey sign-in has no session yet; the returned user names the actor.
  expect(
    authenticationAuditEvent(
      "/passkey/verify-authentication",
      { user: { id: "person-id" } },
      undefined,
    ),
  ).toEqual({
    actorId: "person-id",
    targetUserId: "person-id",
    type: "user.signed-in.passkey",
  });
  expect(
    authenticationAuditEvent("/passkey/verify-authentication", {}, undefined),
  ).toBeUndefined();
});

test("a person leaving a subsidiary by themselves is recorded like a removal", () => {
  expect(
    adminAuditEvent(
      "/organization/leave",
      { organizationId: "subsidiary-id" },
      {
        id: "membership-id",
        organizationId: "subsidiary-id",
        userId: "employee-id",
      },
    ),
  ).toEqual({
    detail: "subsidiary-id",
    targetUserId: "employee-id",
    type: "user.subsidiary.removed",
  });
  expect(
    adminAuditEvent("/organization/leave", { organizationId: "x" }, null),
  ).toBeUndefined();
});
