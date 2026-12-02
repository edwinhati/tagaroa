import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";

import { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";

import { DrizzleAccessControlRepository } from "../../src/modules/access-control/infrastructure/persistence/drizzle/drizzle-access-control.repository";
import { OrgStructureFacade } from "../../src/modules/auth/org-structure.facade";
import type { Database } from "../../src/platform/database/database.module";
import { prepareTestDatabase, testEnv } from "../database";

setDefaultTimeout(60_000);

/**
 * ADR 0005: access granted on a unit reaches every unit below it, never above, and only
 * while its holder is still a member of the unit it was granted on.
 * Tree: division → department → team, plus two units that point at each other.
 */
const run = crypto.randomUUID().slice(0, 8);
const id = (name: string) => `${name}-${run}`;
const USERS = ["head", "lead", "moved"].map(id);
const RESCUER = id("rescuer");
let client: SQL;
let repository: DrizzleAccessControlRepository;

beforeAll(async () => {
  await prepareTestDatabase();
  client = new SQL(testEnv.DATABASE_URL);
  repository = new DrizzleAccessControlRepository(
    drizzle({ client }) as unknown as Database,
  );
  await client`insert into auth.organization (id, name, slug, created_at) values (${id("org")}, 'Org', ${id("org")}, now())`;
  const unit = (name: string, kind: string, parent: string | null) =>
    client`insert into auth.team (id, organization_id, name, kind, parent_team_id, created_at) values (${id(name)}, ${id("org")}, ${name}, ${kind}, ${parent && id(parent)}, now())`;
  await unit("division", "division", null);
  await unit("department", "department", "division");
  await unit("team", "team", "department");
  await unit("loop-a", "team", null);
  await unit("loop-b", "team", "loop-a");
  await client`update auth.team set parent_team_id = ${id("loop-b")} where id = ${id("loop-a")}`;

  for (const user of USERS) {
    await client`insert into auth."user" (id, name, email, two_factor_enabled, created_at, updated_at) values (${user}, ${user}, ${`${user}@tagaroa.test`}, true, now(), now())`;
    await client`insert into auth.member (id, user_id, organization_id, role, created_at) values (${`m-${user}`}, ${user}, ${id("org")}, 'member', now())`;
  }
  const join = (user: string, team: string) =>
    client`insert into auth.team_member (id, user_id, team_id) values (${id(`tm-${user}-${team}`)}, ${id(user)}, ${id(team)})`;
  await join("head", "division");
  await join("head", "loop-a");
  await join("lead", "team");
  // Granted on the division, since moved down to the team.
  await join("moved", "team");

  await client`insert into access_control.access_role (id, key, name, description) values (${id("role")}, ${id("role")}, ${id("role")}, 'Fixture')`;
  await client`insert into access_control.access_role_permission (role_id, permission) values (${id("role")}, 'domain:administer')`;
  const grant = (user: string, team: string) =>
    client`insert into access_control.access_assignment (id, role_id, user_id, organization_id, team_id, scope_key) values (${id(`g-${user}-${team}`)}, ${id("role")}, ${id(user)}, ${id("org")}, ${id(team)}, ${id(team)})`;
  await grant("head", "division");
  await grant("head", "loop-a");
  await grant("lead", "team");
  await grant("moved", "division");

  // An emergency elevation on the department, held by someone with no grant at all.
  await client`insert into auth."user" (id, name, email, created_at, updated_at) values (${RESCUER}, 'Rescuer', ${`${RESCUER}@tagaroa.test`}, now(), now())`;
  await client`insert into auth.session (id, user_id, token, created_at, updated_at, expires_at) values (${id("session")}, ${RESCUER}, ${id("token")}, now(), now(), now() + interval '1 hour')`;
  await repository.grantElevation({
    expiresAt: new Date(Date.now() + 15 * 60_000),
    id: id("elevation"),
    organizationId: id("org"),
    permission: "domain:administer",
    reason: "Fixture",
    sessionId: id("session"),
    teamId: id("department"),
    userId: RESCUER,
  });
});

afterAll(async () => {
  await client`delete from access_control.access_assignment where id like ${`%-${run}`}`;
  await client`delete from access_control.access_role where id = ${id("role")}`;
  await client`delete from auth."user" where id in ${client([...USERS, RESCUER])}`;
  await client`delete from auth.organization where id = ${id("org")}`;
  await client.close();
});

const can = (user: string, team: string) =>
  repository.hasEffectivePermission({
    at: new Date(),
    organizationId: id("org"),
    permission: "domain:administer",
    teamId: id(team),
    userId: id(user),
  });

test("a division grant reaches every unit below it", async () => {
  expect(await can("head", "division")).toBe(true);
  expect(await can("head", "department")).toBe(true);
  expect(await can("head", "team")).toBe(true);
});

test("a team grant never reaches up the tree", async () => {
  expect(await can("lead", "team")).toBe(true);
  expect(await can("lead", "department")).toBe(false);
  expect(await can("lead", "division")).toBe(false);
});

test("a grant lapses once its holder leaves the unit it was granted on", async () => {
  expect(await can("moved", "team")).toBe(false);
});

test("a cycle in the tree ends the walk instead of hanging", async () => {
  expect(await can("head", "loop-b")).toBe(true);
  expect(await can("lead", "loop-b")).toBe(false);
});

test("an emergency elevation reaches down the tree, never up", async () => {
  const elevated = (team: string) =>
    repository.hasActiveElevation({
      at: new Date(),
      organizationId: id("org"),
      permission: "domain:administer",
      sessionId: id("session"),
      teamId: id(team),
      userId: RESCUER,
    });
  expect(await elevated("department")).toBe(true);
  expect(await elevated("team")).toBe(true);
  expect(await elevated("division")).toBe(false);
  expect(await elevated("loop-a")).toBe(false);
});

test("deleting a unit makes its children top-level, and access from above stops", async () => {
  await client`delete from auth.team where id = ${id("department")}`;
  const [row] =
    await client`select parent_team_id from auth.team where id = ${id("team")}`;
  expect(row.parent_team_id).toBeNull();
  expect(await can("head", "team")).toBe(false);
  expect(await can("lead", "team")).toBe(true);
});

test("a unit is refused a parent in another subsidiary, or one below itself", async () => {
  const other = id("other-org");
  await client`insert into auth.organization (id, name, slug, created_at) values (${other}, 'Other', ${other}, now())`;
  await client`insert into auth.team (id, organization_id, name, created_at) values (${id("foreign")}, ${other}, 'Foreign', now())`;
  const add = (name: string, parent: string | null) =>
    client`insert into auth.team (id, organization_id, name, parent_team_id, created_at) values (${id(name)}, ${id("org")}, ${name}, ${parent && id(parent)}, now())`;
  await add("top", null);
  await add("middle", "top");
  await add("bottom", "middle");

  const audited: string[] = [];
  const units = new OrgStructureFacade(
    {} as never,
    drizzle({ client }) as unknown as Database,
    {
      record: async ({ type }) => void audited.push(type),
      recent: async () => [],
    },
  );
  const save = (unit: string | null, parent: string | null, name = "Top") =>
    units.saveUnit({
      id: unit && id(unit),
      name,
      organizationId: id("org"),
      parentId: parent && id(parent),
      source: "a test",
    });
  const parentOf = async (unit: string) =>
    (
      await client`select parent_team_id from auth.team where id = ${id(unit)}`
    )[0].parent_team_id;

  for (const [unit, parent, refusal] of [
    ["top", "foreign", "is not in this subsidiary"],
    [null, "foreign", "is not in this subsidiary"],
    [null, "missing", "is not in this subsidiary"],
    ["foreign", null, "is not in this subsidiary"],
    ["top", "bottom", "sits below"],
    ["top", "top", "sits below"],
  ] as const)
    await expect(save(unit, parent)).rejects.toThrow(refusal);
  expect(await parentOf("top")).toBeNull();
  expect(audited).toEqual([]);

  // A real move is recorded once; saving it again changes nothing.
  expect(await save("bottom", "top", "bottom")).toBe(id("bottom"));
  expect(await save("bottom", "top", "bottom")).toBe(id("bottom"));
  expect(await parentOf("bottom")).toBe(id("top"));
  expect(audited).toEqual(["team.updated"]);
  await client`delete from auth.organization where id = ${other}`;
});
