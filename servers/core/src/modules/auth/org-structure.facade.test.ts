import { expect, test } from "bun:test";

import type { AuthService } from "@thallesp/nestjs-better-auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { organization } from "better-auth/plugins/organization";

import type { Database } from "../../platform/database/database.module";
import type { AuditTrail } from "../audit/application/audit.facade";
import type { RecordEventInput } from "../audit/domain/entities/audit-event.entity";
import type { Auth } from "./auth";
import { OrgStructureFacade } from "./org-structure.facade";

const SOURCE = "Frappe HR HR-EMP-00001";

/** `place` through Better Auth's own org adapter, over tables held in memory. */
const world = () => {
  const row = <T extends object>(id: string, rest: T) => ({
    createdAt: new Date(),
    id,
    ...rest,
  });
  const unit = (id: string, organizationId: string) =>
    row(id, { memberCount: 1, name: id, organizationId });
  const tables = {
    account: [],
    invitation: [],
    member: [row("m-1", { organizationId: "a", role: "member", userId: "u" })],
    organization: ["a", "b"].map((id) => row(id, { name: id, slug: id })),
    session: [],
    team: [unit("a-1", "a"), unit("a-2", "a"), unit("b-1", "b")],
    teamMember: ["a-1", "a-2"].map((teamId) =>
      row(`tm-${teamId}`, { teamId, userId: "u" }),
    ),
    user: [row("u", { email: "u@tagaroa.example", name: "U" })],
    verification: [],
  };
  const instance = betterAuth({
    baseURL: "http://localhost",
    database: memoryAdapter(tables),
    plugins: [organization({ teams: { enabled: true } })],
    secret: "a-test-secret-of-more-than-32-characters",
  });
  const audited: string[] = [];
  const org = new OrgStructureFacade(
    { instance } as unknown as AuthService<Auth>,
    {} as Database,
    {
      record: async ({ detail, type }: RecordEventInput) =>
        void audited.push(`${type} ${detail}`),
    } as unknown as AuditTrail,
  );
  return {
    audited,
    org,
    subsidiaries: () => tables.member.map((row) => row.organizationId),
    units: () => tables.teamMember.map((row) => row.teamId).sort(),
  };
};

test("a change of subsidiary leaves the old one and every unit in it", async () => {
  const { audited, org, subsidiaries, units } = world();

  await org.place(
    "u",
    { organizationId: "b", teamId: "b-1" },
    { organizationId: "a", teamId: "a-1" },
    SOURCE,
  );

  expect(subsidiaries()).toEqual(["b"]);
  expect(units()).toEqual(["b-1"]);
  expect(audited).toEqual([
    `user.subsidiary.removed a from ${SOURCE}`,
    `user.subsidiary.added b from ${SOURCE}`,
    `user.team.added b-1 from ${SOURCE}`,
  ]);
});

test("a change of unit leaves only the unit HR placed them in", async () => {
  const { org, subsidiaries, units } = world();

  await org.place(
    "u",
    { organizationId: "a", teamId: null },
    { organizationId: "a", teamId: "a-1" },
    SOURCE,
  );

  expect(subsidiaries()).toEqual(["a"]);
  expect(units()).toEqual(["a-2"]);
});

test("a unit of another subsidiary is refused before anything is left", async () => {
  const { audited, org, subsidiaries, units } = world();

  await expect(
    org.place(
      "u",
      { organizationId: "a", teamId: "b-1" },
      { organizationId: "a", teamId: "a-1" },
      SOURCE,
    ),
  ).rejects.toThrow("Unit b-1 is not in this subsidiary");

  expect(subsidiaries()).toEqual(["a"]);
  expect(units()).toEqual(["a-1", "a-2"]);
  expect(audited).toEqual([]);
});
