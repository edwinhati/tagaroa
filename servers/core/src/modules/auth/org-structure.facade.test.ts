import { expect, test } from "bun:test";

import type { AuthService } from "@thallesp/nestjs-better-auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { organization } from "better-auth/plugins/organization";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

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

type Unit = { name: string; organizationId: string; parentId: string | null };

/**
 * `saveUnit` over a team table held in a map. Every read it makes is by unit id,
 * and the facade's own one adds the subsidiary, so the query's parameters say
 * which row it asked for; the selected fields say which columns.
 */
const unitTable = (units: Record<string, Unit>) => {
  const dialect = new PgDialect();
  const writes: string[] = [];
  const column = { name: "name", organizationId: "organizationId" } as const;
  const database = {
    insert: () => ({
      values: async (
        row: Omit<Unit, "parentId"> & {
          id: string;
          parentTeamId: string | null;
        },
      ) => {
        writes.push(`insert ${row.id}`);
        units[row.id] = {
          name: row.name,
          organizationId: row.organizationId,
          parentId: row.parentTeamId,
        };
      },
    }),
    select: (fields: Record<string, unknown>) => ({
      from: () => ({
        where: (condition: SQL) => {
          const [id, organizationId] = dialect.sqlToQuery(condition)
            .params as string[];
          const unit = units[id!];
          const rows =
            !unit || (organizationId && unit.organizationId !== organizationId)
              ? []
              : [
                  Object.fromEntries(
                    Object.keys(fields).map((field) => [
                      field,
                      field in column
                        ? unit[column[field as keyof typeof column]]
                        : unit.parentId,
                    ]),
                  ),
                ];
          return Object.assign(Promise.resolve(rows), {
            limit: async () => rows,
          });
        },
      }),
    }),
    update: () => ({
      set: (values: { name: string; parentTeamId: string | null }) => ({
        where: async (condition: SQL) => {
          const [id] = dialect.sqlToQuery(condition).params as string[];
          writes.push(`update ${id}`);
          units[id!] = {
            ...units[id!]!,
            name: values.name,
            parentId: values.parentTeamId,
          };
        },
      }),
    }),
  };
  const audited: string[] = [];
  const facade = new OrgStructureFacade(
    {} as AuthService<Auth>,
    database as unknown as Database,
    {
      record: async ({ detail, type }: RecordEventInput) =>
        void audited.push(`${type} ${detail}`),
    } as unknown as AuditTrail,
  );
  return { audited, facade, units, writes };
};

const tree = () =>
  unitTable({
    // engineering > platform > infra, all in subsidiary a; sales in b.
    engineering: { name: "Engineering", organizationId: "a", parentId: null },
    infra: { name: "Infra", organizationId: "a", parentId: "platform" },
    platform: {
      name: "Platform",
      organizationId: "a",
      parentId: "engineering",
    },
    sales: { name: "Sales", organizationId: "b", parentId: null },
  });

const save = (id: string | null, name: string, parentId: string | null) => ({
  id,
  name,
  organizationId: "a",
  parentId,
  source: SOURCE,
});

test("saveUnit refuses a parent from another subsidiary and writes nothing", async () => {
  const { audited, facade, writes } = tree();

  await expect(
    facade.saveUnit(save("platform", "Platform", "sales")),
  ).rejects.toThrow("Parent sales is not in this subsidiary");
  await expect(facade.saveUnit(save(null, "New", "sales"))).rejects.toThrow(
    "Parent sales is not in this subsidiary",
  );
  await expect(facade.saveUnit(save(null, "New", "gone"))).rejects.toThrow(
    "Parent gone is not in this subsidiary",
  );
  expect(writes).toEqual([]);
  expect(audited).toEqual([]);
});

test("saveUnit refuses a parent that sits below the unit, which would close a loop", async () => {
  const { audited, facade, units, writes } = tree();

  await expect(
    facade.saveUnit(save("engineering", "Engineering", "infra")),
  ).rejects.toThrow("Parent infra sits below engineering");
  await expect(
    facade.saveUnit(save("platform", "Platform", "platform")),
  ).rejects.toThrow("Parent platform sits below platform");
  expect(units.engineering!.parentId).toBeNull();
  expect(writes).toEqual([]);
  expect(audited).toEqual([]);
});

test("saveUnit refuses a unit of another subsidiary", async () => {
  const { facade, writes } = tree();

  await expect(facade.saveUnit(save("sales", "Sales", null))).rejects.toThrow(
    "Unit sales is not in this subsidiary",
  );
  expect(writes).toEqual([]);
});

test("saveUnit leaves an unchanged unit alone, and audits a change once", async () => {
  const { audited, facade, units, writes } = tree();

  expect(await facade.saveUnit(save("infra", "Infra", "platform"))).toBe(
    "infra",
  );
  expect(writes).toEqual([]);

  // Moved up beside its old parent: a sibling is not below it.
  expect(await facade.saveUnit(save("infra", "Infra", "engineering"))).toBe(
    "infra",
  );
  expect(units.infra).toEqual({
    name: "Infra",
    organizationId: "a",
    parentId: "engineering",
  });
  expect(writes).toEqual(["update infra"]);
  expect(audited).toEqual([`team.updated infra from ${SOURCE}`]);
});

test("saveUnit creates a new unit under a parent in its subsidiary", async () => {
  const { audited, facade, units } = tree();

  const id = await facade.saveUnit(save(null, "Data", "platform"));

  expect(units[id]).toMatchObject({ name: "Data", parentId: "platform" });
  expect(audited).toEqual([`team.created ${id} from ${SOURCE}`]);
});
