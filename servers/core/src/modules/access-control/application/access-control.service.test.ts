import { describe, expect, mock, setSystemTime, test } from "bun:test";

import { ConflictException } from "@nestjs/common";
import {
  PERMISSION_CATALOG,
  type PermissionKey,
  type AccessAssignmentRecord,
  type AccessRoleRecord,
  type AssignmentView,
} from "@repo/contracts/access-control";

import { type AuditTrail } from "../../audit/application/audit.facade";
import { type Operator } from "../../auth/session-policy";
import { type AccessControlRepository } from "../domain/repositories/access-control.repository";
import { AccessControlService } from "./access-control.service";

const NOW = new Date("2026-09-01T12:00:00.000Z");

const role: AccessRoleRecord = {
  archivedAt: null,
  createdAt: NOW,
  description: "Changes configuration for assigned domains.",
  id: "role-domain-admin",
  key: "domain-administrator",
  name: "Domain administrator",
  permissions: ["domain:administer"],
  system: true,
  updatedAt: NOW,
};

const actor = (overrides: Partial<Operator> = {}): Operator => ({
  id: "operator",
  impersonatedBy: null,
  role: "super-admin",
  twoFactorEnabled: true,
  sessionCreatedAt: new Date("2026-09-01T11:55:00.000Z"),
  sessionId: "session-1",
  ...overrides,
});

const repository = (overrides: Partial<AccessControlRepository> = {}) => {
  const granted: AccessAssignmentRecord[] = [];
  const elevations: string[] = [];
  const implementation: AccessControlRepository = {
    activeElevations: async () => [],
    archiveRole: async () => true,
    createRole: async () => undefined,
    endElevation: async () => true,
    findActiveAssignment: async () => null,
    findRole: async () => role,
    grantAssignment: async (input) => {
      granted.push({ ...input, grantedAt: NOW, revokedAt: null });
    },
    grantElevation: async (input) => {
      elevations.push(input.id);
    },
    hasActiveElevation: async () => false,
    hasEffectivePermission: async () => false,
    isOrganizationMember: async () => true,
    isTeamMember: async () => true,
    listAssignments: async () => [],
    listRoles: async () => [role],
    organizationExists: async () => true,
    revokeAssignment: async () => null,
    roleHasActiveAssignments: async () => false,
    roleKeyOrNameExists: async () => false,
    teamOrganizationId: async () => "subsidiary-1",
    updateAssignmentExpiry: async () => null,
    updateRole: async () => true,
    userHasTwoFactor: async () => true,
    ...overrides,
  };
  return { elevations, granted, implementation };
};

const audit: AuditTrail = {
  recent: async () => [],
  record: async () => undefined,
};

const assignmentInput = {
  expiresAt: null,
  organizationId: "subsidiary-1",
  roleId: role.id,
  scope: "team" as const,
  teamId: "team-1",
  userId: "person-1",
};

const roleInput = {
  description: "Configure assigned domains",
  key: "custom-admin",
  name: "Custom administrator",
  permissions: ["domain:administer"] as PermissionKey[],
};

const assignment: AssignmentView = {
  ...assignmentInput,
  id: "assignment-1",
  grantedAt: NOW,
  grantedBy: "operator",
  revokedAt: null,
  active: true,
  inactiveReason: null,
  role,
};

const auditSpy = () => ({
  recent: async () => [],
  record: mock<AuditTrail["record"]>(async () => undefined),
});

describe("role lifecycle", () => {
  test("counts only the assignments that keep a role from being archived", async () => {
    const listAssignments = mock<AccessControlRepository["listAssignments"]>(
      async () => [
        assignment,
        { ...assignment, id: "expired", expiresAt: NOW },
        {
          ...assignment,
          id: "later",
          expiresAt: new Date(NOW.getTime() + 60_000),
        },
      ],
    );
    const service = new AccessControlService(
      repository({ listAssignments }).implementation,
      audit,
    );
    const { roles } = await service.policy(NOW);
    expect(listAssignments).toHaveBeenCalledWith({ unrevoked: true });
    expect(roles[0]?.assignmentCount).toBe(2);
  });

  test("creates and edits custom roles with an audit event", async () => {
    const createRole = mock<AccessControlRepository["createRole"]>(
      async () => undefined,
    );
    const updateRole = mock<AccessControlRepository["updateRole"]>(
      async () => true,
    );
    const duplicate = mock<AccessControlRepository["roleKeyOrNameExists"]>(
      async () => false,
    );
    const store = repository({
      createRole,
      updateRole,
      roleKeyOrNameExists: duplicate,
      findRole: async () => ({ ...role, system: false }),
    });
    const trail = auditSpy();
    const service = new AccessControlService(store.implementation, trail);
    await service.createRole(roleInput, actor(), NOW);
    expect(createRole).toHaveBeenCalledWith({
      ...roleInput,
      id: expect.any(String),
      userId: "operator",
    });
    await service.updateRole(role.id, roleInput, actor(), NOW);
    expect(duplicate).toHaveBeenLastCalledWith(
      role.key,
      roleInput.name,
      role.id,
    );
    expect(updateRole).toHaveBeenCalledWith({
      description: roleInput.description,
      name: roleInput.name,
      permissions: roleInput.permissions,
      id: role.id,
      userId: "operator",
    });
    expect(trail.record.mock.calls.map(([event]) => event.type)).toEqual([
      "access.role.created",
      "access.role.updated",
    ]);
  });

  test("duplicate names and stale sessions leave roles unchanged", async () => {
    const createRole = mock<AccessControlRepository["createRole"]>(
      async () => undefined,
    );
    const updateRole = mock<AccessControlRepository["updateRole"]>(
      async () => true,
    );
    const store = repository({
      createRole,
      updateRole,
      roleKeyOrNameExists: async () => true,
      findRole: async () => ({ ...role, system: false }),
    });
    const trail = auditSpy();
    const service = new AccessControlService(store.implementation, trail);
    await expect(service.createRole(roleInput, actor(), NOW)).rejects.toThrow(
      "already uses",
    );
    await expect(
      service.updateRole(role.id, roleInput, actor(), NOW),
    ).rejects.toThrow("already uses");
    const stale = actor({
      sessionCreatedAt: new Date(NOW.getTime() - 15 * 60_000),
    });
    await expect(service.createRole(roleInput, stale, NOW)).rejects.toThrow(
      "Sign in again",
    );
    await expect(
      service.updateRole(role.id, roleInput, stale, NOW),
    ).rejects.toThrow("Sign in again");
    await expect(service.archiveRole(role.id, stale, NOW)).rejects.toThrow(
      "Sign in again",
    );
    expect(createRole).not.toHaveBeenCalled();
    expect(updateRole).not.toHaveBeenCalled();
    expect(trail.record).not.toHaveBeenCalled();
  });

  test("a role whose permissions share no scope is neither created nor edited into", async () => {
    const createRole = mock<AccessControlRepository["createRole"]>(
      async () => undefined,
    );
    const updateRole = mock<AccessControlRepository["updateRole"]>(
      async () => true,
    );
    const service = new AccessControlService(
      repository({
        createRole,
        findRole: async () => ({ ...role, system: false }),
        updateRole,
      }).implementation,
      audit,
    );
    const empty = { ...roleInput, permissions: [] };
    await expect(service.createRole(empty, actor(), NOW)).rejects.toThrow(
      "do not share an assignable scope",
    );
    await expect(
      service.updateRole(role.id, empty, actor(), NOW),
    ).rejects.toThrow("do not share an assignable scope");
    expect(createRole).not.toHaveBeenCalled();
    expect(updateRole).not.toHaveBeenCalled();
  });

  test("archived and built-in roles reject edits and archiving", async () => {
    for (const existing of [null, { ...role, archivedAt: NOW }, role]) {
      const updateRole = mock<AccessControlRepository["updateRole"]>(
        async () => true,
      );
      const archiveRole = mock<AccessControlRepository["archiveRole"]>(
        async () => true,
      );
      const store = repository({
        findRole: async () => existing,
        updateRole,
        archiveRole,
      });
      const trail = auditSpy();
      const service = new AccessControlService(store.implementation, trail);
      const message = existing === role ? "Built-in roles" : "Role not found";
      await expect(
        service.updateRole(role.id, roleInput, actor(), NOW),
      ).rejects.toThrow(message);
      await expect(service.archiveRole(role.id, actor(), NOW)).rejects.toThrow(
        message,
      );
      expect(updateRole).not.toHaveBeenCalled();
      expect(archiveRole).not.toHaveBeenCalled();
      expect(trail.record).not.toHaveBeenCalled();
    }
  });

  test("a role archived after it was read is not reported as edited or archived again", async () => {
    // Both reads saw a live role; the guarded writes then matched nothing.
    const store = repository({
      archiveRole: async () => false,
      findRole: async () => ({ ...role, system: false }),
      updateRole: async () => false,
    });
    const trail = auditSpy();
    const service = new AccessControlService(store.implementation, trail);
    await expect(
      service.updateRole(role.id, roleInput, actor(), NOW),
    ).rejects.toThrow("Role not found");
    await expect(service.archiveRole(role.id, actor(), NOW)).rejects.toThrow(
      "Role not found",
    );
    expect(trail.record).not.toHaveBeenCalled();
  });

  test("archive refuses active assignments instead of silently revoking them", async () => {
    const archiveRole = mock<AccessControlRepository["archiveRole"]>(
      async () => true,
    );
    const revokeAssignment = mock<AccessControlRepository["revokeAssignment"]>(
      async () => null,
    );
    const active = mock<AccessControlRepository["roleHasActiveAssignments"]>(
      async () => true,
    );
    const store = repository({
      archiveRole,
      revokeAssignment,
      roleHasActiveAssignments: active,
      findRole: async () => ({ ...role, system: false }),
    });
    const trail = auditSpy();
    const service = new AccessControlService(store.implementation, trail);
    await expect(service.archiveRole(role.id, actor(), NOW)).rejects.toThrow(
      "Revoke or expire",
    );
    expect(active).toHaveBeenCalledWith(role.id, NOW);
    expect(archiveRole).not.toHaveBeenCalled();
    expect(trail.record).not.toHaveBeenCalled();
    active.mockResolvedValue(false);
    expect(await service.archiveRole(role.id, actor(), NOW)).toEqual({
      archived: true,
    });
    expect(archiveRole).toHaveBeenCalledWith(role.id, "operator", NOW);
    expect(revokeAssignment).not.toHaveBeenCalled();
    expect(trail.record).toHaveBeenCalledWith({
      actorId: "operator",
      detail: role.key,
      type: "access.role.archived",
    });
  });
});

describe("assignment scope validation", () => {
  test("rejects missing subsidiaries, missing teams and mismatched parents before writing", async () => {
    for (const scenario of [
      {
        organizationExists: false,
        teamId: "team-1",
        parent: "subsidiary-1",
        scope: "team",
        message: "Subsidiary not found",
      },
      {
        organizationExists: true,
        teamId: null,
        parent: null,
        scope: "team",
        message: "Choose a team",
      },
      {
        organizationExists: true,
        teamId: "team-1",
        parent: null,
        scope: "team",
        message: "does not belong",
      },
      {
        organizationExists: true,
        teamId: "team-1",
        parent: "subsidiary-2",
        scope: "team",
        message: "does not belong",
      },
      {
        organizationExists: true,
        teamId: "team-1",
        parent: "subsidiary-1",
        scope: "subsidiary",
        message: "cannot include a team",
      },
    ] as const) {
      const store = repository({
        organizationExists: async () => scenario.organizationExists,
        teamOrganizationId: async () => scenario.parent,
      });
      const trail = auditSpy();
      const service = new AccessControlService(store.implementation, trail);
      await expect(
        service.grantAssignment(
          {
            ...assignmentInput,
            teamId: scenario.teamId,
            scope: scenario.scope,
          },
          actor(),
          NOW,
        ),
      ).rejects.toThrow(scenario.message);
      expect(store.granted).toEqual([]);
      expect(trail.record).not.toHaveBeenCalled();
    }
  });

  test("a missing or archived role, or one with nothing to grant, cannot be assigned", async () => {
    for (const [found, message] of [
      [null, "Role not found"],
      [{ ...role, archivedAt: NOW }, "Role not found"],
      [{ ...role, permissions: [] }, "cannot be assigned at that scope"],
    ] as const) {
      const store = repository({
        findRole: async () =>
          found && { ...found, permissions: [...found.permissions] },
      });
      const service = new AccessControlService(store.implementation, audit);
      await expect(
        service.grantAssignment(assignmentInput, actor(), NOW),
      ).rejects.toThrow(message);
      expect(store.granted).toEqual([]);
    }
  });

  test("roles with undeclared permissions cannot be assigned", async () => {
    const store = repository({
      findRole: async () => ({ ...role, permissions: ["unknown:permission"] }),
    });
    const service = new AccessControlService(store.implementation, audit);
    await expect(
      service.grantAssignment(assignmentInput, actor(), NOW),
    ).rejects.toThrow("does not know");
    expect(store.granted).toEqual([]);
  });
});

describe("assignment expiry and revocation", () => {
  test("past and current expiration dates cannot change or create an assignment", async () => {
    const update = mock<AccessControlRepository["updateAssignmentExpiry"]>(
      async () => assignment,
    );
    const store = repository({
      listAssignments: async () => [assignment],
      updateAssignmentExpiry: update,
    });
    const trail = auditSpy();
    const service = new AccessControlService(store.implementation, trail);
    for (const expiresAt of [new Date(NOW.getTime() - 1), NOW]) {
      await expect(
        service.updateAssignmentExpiry(assignment.id, expiresAt, actor(), NOW),
      ).rejects.toThrow("in the future");
      await expect(
        service.grantAssignment(
          { ...assignmentInput, expiresAt },
          actor(),
          NOW,
        ),
      ).rejects.toThrow("in the future");
    }
    expect(update).not.toHaveBeenCalled();
    expect(store.granted).toEqual([]);
    expect(trail.record).not.toHaveBeenCalled();
  });

  test("privileged expiry changes require a super-admin and fresh session", async () => {
    const update = mock<AccessControlRepository["updateAssignmentExpiry"]>(
      async () => assignment,
    );
    const store = repository({
      listAssignments: async () => [assignment],
      updateAssignmentExpiry: update,
    });
    const service = new AccessControlService(store.implementation, audit);
    await expect(
      service.updateAssignmentExpiry(
        assignment.id,
        null,
        actor({ role: "admin" }),
        NOW,
      ),
    ).rejects.toThrow("Only a super administrator");
    await expect(
      service.updateAssignmentExpiry(
        assignment.id,
        null,
        actor({ sessionCreatedAt: new Date(NOW.getTime() - 15 * 60_000) }),
        NOW,
      ),
    ).rejects.toThrow("Sign in again");
    expect(update).not.toHaveBeenCalled();
  });

  test("expiry changes and revocation record their actor, target and details", async () => {
    const update = mock<AccessControlRepository["updateAssignmentExpiry"]>(
      async () => assignment,
    );
    const revoke = mock<AccessControlRepository["revokeAssignment"]>(
      async () => assignment,
    );
    const store = repository({
      listAssignments: async () => [assignment],
      updateAssignmentExpiry: update,
      revokeAssignment: revoke,
    });
    const trail = auditSpy();
    const service = new AccessControlService(store.implementation, trail);
    for (const expiresAt of [new Date(NOW.getTime() + 1), null]) {
      expect(
        await service.updateAssignmentExpiry(
          assignment.id,
          expiresAt,
          actor(),
          NOW,
        ),
      ).toEqual(assignment);
      expect(update).toHaveBeenLastCalledWith(assignment.id, expiresAt);
      expect(trail.record).toHaveBeenLastCalledWith({
        actorId: "operator",
        targetUserId: assignment.userId,
        detail: expiresAt?.toISOString() ?? "No expiration",
        type: "access.assignment.expiry-updated",
      });
    }
    expect(await service.revokeAssignment(assignment.id, actor(), NOW)).toEqual(
      { revoked: true },
    );
    expect(revoke).toHaveBeenCalledWith(assignment.id, "operator", NOW);
    expect(trail.record).toHaveBeenLastCalledWith({
      actorId: "operator",
      targetUserId: assignment.userId,
      detail: assignment.roleId,
      type: "access.assignment.revoked",
    });
  });

  test("missing or revoked assignments cannot be edited or audited as revoked", async () => {
    for (const rows of [[], [{ ...assignment, revokedAt: NOW }]]) {
      const update = mock<AccessControlRepository["updateAssignmentExpiry"]>(
        async () => null,
      );
      const store = repository({
        listAssignments: async () => rows,
        updateAssignmentExpiry: update,
      });
      const trail = auditSpy();
      const service = new AccessControlService(store.implementation, trail);
      await expect(
        service.updateAssignmentExpiry(assignment.id, null, actor(), NOW),
      ).rejects.toThrow("Assignment not found");
      await expect(
        service.revokeAssignment(assignment.id, actor(), NOW),
      ).rejects.toThrow("Active assignment not found");
      expect(update).not.toHaveBeenCalled();
      expect(trail.record).not.toHaveBeenCalled();
    }
  });

  test("an expired assignment cannot be revived by moving its expiry", async () => {
    const update = mock<AccessControlRepository["updateAssignmentExpiry"]>(
      async () => null,
    );
    const store = repository({
      listAssignments: async () => [
        { ...assignment, expiresAt: new Date(NOW.getTime() - 1) },
      ],
      updateAssignmentExpiry: update,
    });
    const trail = auditSpy();
    const service = new AccessControlService(store.implementation, trail);
    await expect(
      service.updateAssignmentExpiry(
        assignment.id,
        new Date(NOW.getTime() + 86_400_000),
        actor(),
        NOW,
      ),
    ).rejects.toThrow("This assignment has expired");
    expect(update).not.toHaveBeenCalled();
    expect(trail.record).not.toHaveBeenCalled();
  });

  test("an assignment revoked between the read and the write is not audited as changed", async () => {
    // Read while active; the guarded update then matches nothing because a
    // concurrent revoke landed first.
    const update = mock<AccessControlRepository["updateAssignmentExpiry"]>(
      async () => null,
    );
    const store = repository({
      listAssignments: async () => [assignment],
      updateAssignmentExpiry: update,
    });
    const trail = auditSpy();
    const service = new AccessControlService(store.implementation, trail);
    await expect(
      service.updateAssignmentExpiry(assignment.id, null, actor(), NOW),
    ).rejects.toThrow("Assignment not found");
    expect(update).toHaveBeenCalledWith(assignment.id, null);
    expect(trail.record).not.toHaveBeenCalled();
  });
});

test("can delegates the exact permission and scope with the decision time", async () => {
  const effective = mock<AccessControlRepository["hasEffectivePermission"]>(
    async () => false,
  );
  const elevation = mock<AccessControlRepository["hasActiveElevation"]>(
    async () => false,
  );
  const store = repository({
    hasEffectivePermission: effective,
    hasActiveElevation: elevation,
  });
  const trail = auditSpy();
  const service = new AccessControlService(store.implementation, trail);
  const before = Date.now();
  const input = {
    operator: actor({ id: "person-1" }),
    organizationId: "subsidiary-1",
    teamId: "team-1",
    permission: "domain:administer" as const,
  };
  expect(await service.can(input)).toBe(false);
  const decision = effective.mock.calls[0]![0];
  expect(decision).toMatchObject({
    organizationId: "subsidiary-1",
    permission: "domain:administer",
    sessionId: "session-1",
    teamId: "team-1",
    userId: "person-1",
  });
  expect(decision.at.getTime()).toBeGreaterThanOrEqual(before);
  expect(decision.at.getTime()).toBeLessThanOrEqual(Date.now());
  expect(elevation).toHaveBeenCalledWith(decision);
  expect(trail.record).not.toHaveBeenCalled();
  effective.mockResolvedValue(true);
  expect(await service.can(input)).toBe(true);
  expect(elevation).toHaveBeenCalledTimes(1);
});

test("emergency decisions use the current time through the exact expiry boundary", async () => {
  const expiresAt = new Date(NOW.getTime() + 15 * 60_000);
  const elevation = mock<AccessControlRepository["hasActiveElevation"]>(
    async ({ at }) => at < expiresAt,
  );
  const store = repository({ hasActiveElevation: elevation });
  const trail = auditSpy();
  const service = new AccessControlService(store.implementation, trail);
  const scope = {
    organizationId: "subsidiary-1",
    teamId: "team-1",
    permission: "domain:administer" as const,
  };
  const input = { ...scope, operator: actor() };
  try {
    for (const [at, allowed] of [
      [new Date(expiresAt.getTime() - 1), true],
      [expiresAt, false],
      [new Date(expiresAt.getTime() + 1), false],
    ] as const) {
      setSystemTime(at);
      expect(await service.can(input)).toBe(allowed);
      expect(elevation).toHaveBeenLastCalledWith({
        ...scope,
        at,
        sessionId: "session-1",
        userId: "operator",
      });
    }
    expect(trail.record).toHaveBeenCalledTimes(1);
    expect(trail.record).toHaveBeenCalledWith({
      actorId: "operator",
      detail: "domain:administer on team-1",
      type: "access.break-glass.used",
    });
  } finally {
    setSystemTime();
  }
});

describe("AccessControlService", () => {
  test("only a super-admin can grant a privileged role", async () => {
    const store = repository();
    const service = new AccessControlService(store.implementation, audit);

    await expect(
      service.grantAssignment(assignmentInput, actor({ role: "admin" }), NOW),
    ).rejects.toThrow("Only a super administrator");
    expect(store.granted).toHaveLength(0);
  });

  test("requires fresh authentication and assignee MFA for a privileged grant", async () => {
    const staleStore = repository();
    const staleService = new AccessControlService(
      staleStore.implementation,
      audit,
    );
    await expect(
      staleService.grantAssignment(
        assignmentInput,
        actor({ sessionCreatedAt: new Date("2026-09-01T11:44:59.000Z") }),
        NOW,
      ),
    ).rejects.toThrow("Sign in again");

    const noMfaStore = repository({ userHasTwoFactor: async () => false });
    const noMfaService = new AccessControlService(
      noMfaStore.implementation,
      audit,
    );
    await expect(
      noMfaService.grantAssignment(assignmentInput, actor(), NOW),
    ).rejects.toThrow("two-factor authentication");
    expect(noMfaStore.granted).toHaveLength(0);
  });

  test("records a valid scoped assignment", async () => {
    const store = repository();
    const service = new AccessControlService(store.implementation, audit);

    await service.grantAssignment(assignmentInput, actor(), NOW);

    expect(store.granted).toHaveLength(1);
    expect(store.granted[0]).toMatchObject({
      organizationId: "subsidiary-1",
      roleId: role.id,
      teamId: "team-1",
      userId: "person-1",
    });
  });

  test("granting access the person already holds answers with it, unwritten and unaudited", async () => {
    // A permanent grant and one that ends later are both still held.
    for (const live of [
      assignment,
      { ...assignment, expiresAt: new Date(NOW.getTime() + 1) },
    ]) {
      const trail = auditSpy();
      const revokeAssignment = mock<
        AccessControlRepository["revokeAssignment"]
      >(async () => null);
      const store = repository({
        findActiveAssignment: async () => live,
        revokeAssignment,
      });
      const service = new AccessControlService(store.implementation, trail);

      expect(
        await service.grantAssignment(assignmentInput, actor(), NOW),
      ).toEqual(live);
      expect(store.granted).toHaveLength(0);
      expect(revokeAssignment).not.toHaveBeenCalled();
      expect(trail.record).not.toHaveBeenCalled();
    }
  });

  test("an expired holding, even one ending this instant, is revoked by the actor and replaced", async () => {
    const trail = auditSpy();
    const revokeAssignment = mock<AccessControlRepository["revokeAssignment"]>(
      async () => null,
    );
    const store = repository({
      findActiveAssignment: async () => ({ ...assignment, expiresAt: NOW }),
      revokeAssignment,
    });
    const service = new AccessControlService(store.implementation, trail);

    const granted = await service.grantAssignment(
      assignmentInput,
      actor(),
      NOW,
    );

    expect(revokeAssignment.mock.calls).toEqual([
      [assignment.id, "operator", NOW],
    ]);
    expect(store.granted).toHaveLength(1);
    expect(granted.id).not.toBe(assignment.id);
    expect(granted).toMatchObject({ grantedBy: "operator", revokedAt: null });
    expect(trail.record).toHaveBeenCalledTimes(1);
  });

  test("a grant that loses the unique-index race answers with the winner's row", async () => {
    let reads = 0;
    const trail = auditSpy();
    const store = repository({
      // Empty for the pre-check, then the concurrent request's committed row.
      findActiveAssignment: async () => (reads++ === 0 ? null : assignment),
      grantAssignment: async () => {
        throw new Error("insert failed", { cause: { errno: "23505" } });
      },
    });
    const service = new AccessControlService(store.implementation, trail);

    expect(
      await service.grantAssignment(assignmentInput, actor(), NOW),
    ).toEqual(assignment);
    expect(trail.record).not.toHaveBeenCalled();
  });

  test("a grant whose race winner is already gone is a conflict", async () => {
    const trail = auditSpy();
    const store = repository({
      findActiveAssignment: async () => null,
      grantAssignment: async () => {
        throw new Error("insert failed", { cause: { errno: "23505" } });
      },
    });
    const service = new AccessControlService(store.implementation, trail);

    await expect(
      service.grantAssignment(assignmentInput, actor(), NOW),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(trail.record).not.toHaveBeenCalled();
  });

  test("a failed grant that is not a duplicate still fails", async () => {
    const store = repository({
      grantAssignment: async () => {
        throw new Error("connection lost");
      },
    });
    const service = new AccessControlService(store.implementation, audit);

    await expect(
      service.grantAssignment(assignmentInput, actor(), NOW),
    ).rejects.toThrow("connection lost");
  });

  test("break-glass is super-admin-only and bound to the current session", async () => {
    const store = repository();
    const service = new AccessControlService(store.implementation, audit);
    const input = {
      organizationId: "subsidiary-1",
      permission: "domain:administer",
      reason: "Restore access after an accidental revocation.",
      scope: "team" as const,
      teamId: "team-1",
    };

    await expect(
      service.activateBreakGlass(input, actor({ role: "admin" }), NOW),
    ).rejects.toThrow("Only a super administrator");

    for (const [over, message] of [
      [{ permission: "unknown:permission" }, "does not allow emergency access"],
      [{ scope: "group" as "team" }, "cannot be used at that scope"],
    ] as const)
      await expect(
        service.activateBreakGlass({ ...input, ...over }, actor(), NOW),
      ).rejects.toThrow(message);
    expect(store.elevations).toEqual([]);

    const elevation = await service.activateBreakGlass(input, actor(), NOW);
    expect(store.elevations).toEqual([elevation.id]);
    expect(elevation).toMatchObject({
      sessionId: "session-1",
      userId: "operator",
    });
    expect(elevation.expiresAt.toISOString()).toBe("2026-09-01T12:15:00.000Z");
  });
});

test("a subsidiary grant or elevation cannot authorize a team from another subsidiary", async () => {
  for (const teamOrganizationId of [null, "subsidiary-2"]) {
    const store = repository({
      teamOrganizationId: async () => teamOrganizationId,
      hasEffectivePermission: async () => true,
      hasActiveElevation: async () => true,
    });
    const service = new AccessControlService(store.implementation, audit);
    expect(
      await service.can({
        operator: actor(),
        organizationId: "subsidiary-1",
        permission: "domain:administer",
        teamId: "foreign-team",
      }),
    ).toBe(false);
  }
});

test("invalid, future and boundary-old authentication cannot grant privileged access", async () => {
  for (const sessionCreatedAt of [
    new Date("invalid"),
    new Date(NOW.getTime() + 1),
    new Date(NOW.getTime() - 15 * 60_000),
  ]) {
    const store = repository();
    const service = new AccessControlService(store.implementation, audit);
    await expect(
      service.grantAssignment(
        assignmentInput,
        actor({ sessionCreatedAt }),
        NOW,
      ),
    ).rejects.toThrow("Sign in again");
    expect(store.granted).toHaveLength(0);
  }
});

test("valid scopes still require a grant or an audited super-admin elevation", async () => {
  const input = {
    organizationId: "subsidiary-1",
    permission: "domain:administer" as const,
    teamId: "team-1",
  };
  const events: string[] = [];
  const trail: AuditTrail = {
    recent: async () => [],
    record: async (event) => {
      events.push(event.type);
    },
  };
  for (const [normal, elevated, role, allowed] of [
    [false, false, "super-admin", false],
    [true, false, "user", true],
    [false, true, "user", false],
    [false, true, "super-admin", true],
  ] as const) {
    const store = repository({
      hasEffectivePermission: async () => normal,
      hasActiveElevation: async () => elevated,
    });
    const service = new AccessControlService(store.implementation, trail);
    expect(await service.can({ ...input, operator: actor({ role }) })).toBe(
      allowed,
    );
  }
  expect(events).toEqual(["access.break-glass.used"]);
});

test("an impersonated session cannot change access as the person it impersonates", async () => {
  const store = repository();
  const trail = auditSpy();
  const service = new AccessControlService(store.implementation, trail);
  const impersonated = actor({ impersonatedBy: "other-super-admin" });
  const breakGlass = {
    organizationId: "subsidiary-1",
    permission: "domain:administer",
    reason: "Restore access after an accidental revocation.",
    scope: "team" as const,
    teamId: "team-1",
  };
  for (const attempt of [
    () => service.grantAssignment(assignmentInput, impersonated, NOW),
    () => service.activateBreakGlass(breakGlass, impersonated, NOW),
    () => service.createRole(roleInput, impersonated, NOW),
    () => service.updateRole(role.id, roleInput, impersonated, NOW),
    () => service.archiveRole(role.id, impersonated, NOW),
    () =>
      service.updateAssignmentExpiry("assignment-1", null, impersonated, NOW),
    () => service.revokeAssignment("assignment-1", impersonated, NOW),
    () => service.endBreakGlass("elevation-1", impersonated, NOW),
  ])
    await expect(attempt()).rejects.toMatchObject({ status: 403 });
  expect(store.granted).toHaveLength(0);
  expect(store.elevations).toHaveLength(0);
  expect(trail.record).not.toHaveBeenCalled();
});

describe("effectivePermissions", () => {
  const scope = { organizationId: "subsidiary-1", teamId: "team-1" };

  test("lists the catalog permissions the person holds, asking about each one", async () => {
    const held = new Set<PermissionKey>(["domain:administer"]);
    const asked: PermissionKey[] = [];
    const store = repository({
      hasEffectivePermission: async ({ permission }) => {
        asked.push(permission);
        return held.has(permission);
      },
    });
    const service = new AccessControlService(store.implementation, audit);
    expect(
      await service.effectivePermissions({
        ...scope,
        operator: actor({ role: "user" }),
      }),
    ).toEqual(["domain:administer"]);
    expect(asked).toEqual(Object.keys(PERMISSION_CATALOG) as PermissionKey[]);
  });

  test("listing what emergency access allows does not record it as used", async () => {
    const store = repository({
      hasEffectivePermission: async () => false,
      hasActiveElevation: async ({ permission }) =>
        permission === "domain:administer",
    });
    const trail = auditSpy();
    const service = new AccessControlService(store.implementation, trail);
    expect(
      await service.effectivePermissions({ ...scope, operator: actor() }),
    ).toEqual(["domain:administer"]);
    expect(trail.record).not.toHaveBeenCalled();
  });

  test("a person who holds nothing gets an empty list", async () => {
    const store = repository({ hasEffectivePermission: async () => false });
    const service = new AccessControlService(store.implementation, audit);
    expect(
      await service.effectivePermissions({
        ...scope,
        operator: actor({ role: "user" }),
      }),
    ).toEqual([]);
  });

  test("a team from another subsidiary yields no permissions", async () => {
    const store = repository({
      hasEffectivePermission: async () => true,
      teamOrganizationId: async () => "subsidiary-2",
    });
    const service = new AccessControlService(store.implementation, audit);
    expect(
      await service.effectivePermissions({ ...scope, operator: actor() }),
    ).toEqual([]);
  });
});

describe("endBreakGlass", () => {
  test("ends the elevation this session holds and records that it ended", async () => {
    const endElevation = mock<AccessControlRepository["endElevation"]>(
      async () => true,
    );
    const store = repository({ endElevation });
    const trail = auditSpy();
    const service = new AccessControlService(store.implementation, trail);

    expect(await service.endBreakGlass("elevation-1", actor(), NOW)).toEqual({
      ended: true,
    });
    // Keyed by the session, so one session cannot end another's elevation.
    expect(endElevation).toHaveBeenCalledWith("elevation-1", "session-1", NOW);
    expect(trail.record).toHaveBeenCalledWith({
      actorId: "operator",
      detail: "elevation-1",
      type: "access.break-glass.ended",
    });
  });

  test("an elevation the repository could not end for this session is a 404, unaudited", async () => {
    const store = repository({ endElevation: async () => false });
    const trail = auditSpy();
    const service = new AccessControlService(store.implementation, trail);

    await expect(
      service.endBreakGlass("elevation-1", actor(), NOW),
    ).rejects.toThrow("Active emergency access not found.");
    expect(trail.record).not.toHaveBeenCalled();
  });
});

describe("refusals that write nothing", () => {
  test("a grant to someone outside the subsidiary or team is refused, unwritten and unaudited", async () => {
    for (const [overrides, message] of [
      [
        { isOrganizationMember: async () => false },
        "not a member of this subsidiary",
      ],
      [{ isTeamMember: async () => false }, "not a member of this team"],
    ] as const) {
      const store = repository(overrides);
      const trail = auditSpy();
      const service = new AccessControlService(store.implementation, trail);

      await expect(
        service.grantAssignment(assignmentInput, actor(), NOW),
      ).rejects.toThrow(message);
      expect(store.granted).toHaveLength(0);
      expect(trail.record).not.toHaveBeenCalled();
    }
  });

  test("a subsidiary-wide grant does not ask whether the person is on a team", async () => {
    const isTeamMember = mock<AccessControlRepository["isTeamMember"]>(
      async () => false,
    );
    const store = repository({ isTeamMember });
    const service = new AccessControlService(store.implementation, audit);

    await service.grantAssignment(
      { ...assignmentInput, scope: "subsidiary", teamId: null },
      actor(),
      NOW,
    );

    expect(isTeamMember).not.toHaveBeenCalled();
    expect(store.granted).toHaveLength(1);
  });

  test("emergency access names a permission the catalog allows it for", async () => {
    const store = repository();
    const trail = auditSpy();
    const service = new AccessControlService(store.implementation, trail);

    await expect(
      service.activateBreakGlass(
        {
          organizationId: "subsidiary-1",
          permission: "domain:delete-everything",
          reason: "Incident 42",
          scope: "subsidiary",
          teamId: null,
        },
        actor(),
        NOW,
      ),
    ).rejects.toThrow("does not allow emergency access");
    expect(store.elevations).toHaveLength(0);
    expect(trail.record).not.toHaveBeenCalled();
  });

  test("a role with no permissions has no scope to be assigned at", async () => {
    const createRole = mock<AccessControlRepository["createRole"]>(
      async () => undefined,
    );
    const store = repository({ createRole });
    const service = new AccessControlService(store.implementation, audit);

    await expect(
      service.createRole({ ...roleInput, permissions: [] }, actor(), NOW),
    ).rejects.toThrow("do not share an assignable scope");
    expect(createRole).not.toHaveBeenCalled();
  });
});
