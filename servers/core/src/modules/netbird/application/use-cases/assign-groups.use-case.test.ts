import { describe, expect, mock, test } from "bun:test";

import type { Operator } from "../../../auth/session-policy";
import type { NetworkDirectory } from "../../domain/network-directory.port";
import type { NetworkAccessRepository } from "../../domain/repositories/network-access.repository";
import { AssignGroupsUseCase } from "./assign-groups.use-case";

const operator = (over: Partial<Operator> = {}): Operator => ({
  id: "super",
  impersonatedBy: null,
  role: "super-admin",
  sessionCreatedAt: new Date(),
  sessionId: "s1",
  twoFactorEnabled: true,
  ...over,
});

const setup = (scopeExists = true) => {
  const replaceAssignments = mock(async () => {});
  const record = mock(async () => {});
  const now = mock(() => {});
  const useCase = new AssignGroupsUseCase(
    {
      configured: true,
      groups: async () => [{ id: "g1", name: "Engineering VPN" }],
    } as unknown as NetworkDirectory,
    {
      replaceAssignments,
      scopeExists: async () => scopeExists,
    } as unknown as NetworkAccessRepository,
    { record, recent: async () => [] },
    { now },
  );
  return { now, record, replaceAssignments, useCase };
};
const input = { groupIds: ["g1"], organizationId: "acme", teamId: "eng" };

describe("AssignGroupsUseCase", () => {
  test("replaces the unit's groups, records it and starts a pass", async () => {
    const { now, record, replaceAssignments, useCase } = setup();
    await useCase.execute(input, operator());
    expect(replaceAssignments).toHaveBeenCalledWith("acme", "eng", ["g1"]);
    expect(record).toHaveBeenCalledWith({
      actorId: "super",
      detail: "eng: Engineering VPN",
      type: "netbird.groups.assigned",
    });
    expect(now).toHaveBeenCalled();
  });

  test("refuses a group NetBird does not have", async () => {
    const { replaceAssignments, useCase } = setup();
    await expect(
      useCase.execute({ ...input, groupIds: ["nope"] }, operator()),
    ).rejects.toThrow("Choose groups that exist in NetBird.");
    expect(replaceAssignments).not.toHaveBeenCalled();
  });

  test("refuses a unit outside the subsidiary", async () => {
    await expect(
      setup(false).useCase.execute(input, operator()),
    ).rejects.toThrow("Unit not found in this subsidiary.");
  });

  test("refuses an old sign-in and an impersonated session", async () => {
    const { replaceAssignments, useCase } = setup();
    await expect(
      useCase.execute(input, operator({ sessionCreatedAt: new Date(0) })),
    ).rejects.toThrow();
    await expect(
      useCase.execute(input, operator({ impersonatedBy: "someone" })),
    ).rejects.toThrow();
    expect(replaceAssignments).not.toHaveBeenCalled();
  });
});
