import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";

import { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";

import { DrizzleAccessControlRepository } from "../../src/modules/access-control/infrastructure/persistence/drizzle/drizzle-access-control.repository";
import type { Database } from "../../src/platform/database/database.module";
import { prepareTestDatabase, testEnv } from "../database";

setDefaultTimeout(60_000);

/**
 * `listAssignments` is where the admin console learns whether a grant still
 * works, and why not. Each failing fixture trips one rung of its ladder and,
 * above the last rung, the one below it too, so the test pins the order as well
 * as the rungs. The expiry is a fixed past date, not the database clock, so the
 * session's time zone cannot move it.
 */
const run = crypto.randomUUID().slice(0, 8);
const id = (name: string) => `${name}-${run}`;
const USERS = [
  "ok",
  "nomfa",
  "offteam",
  "orgwide",
  "outsider",
  "stranger",
  "teamless",
].map(id);
const ROLES = ["active", "archived", "plain"].map(id);
let client: SQL;
let repository: DrizzleAccessControlRepository;

beforeAll(async () => {
  await prepareTestDatabase();
  client = new SQL(testEnv.DATABASE_URL);
  repository = new DrizzleAccessControlRepository(
    drizzle({ client }) as unknown as Database,
  );
  for (const user of USERS) {
    const mfa = [
      id("ok"),
      id("offteam"),
      id("orgwide"),
      id("outsider"),
      id("stranger"),
    ].includes(user);
    await client`insert into auth."user" (id, name, email, two_factor_enabled, created_at, updated_at) values (${user}, ${user}, ${`${user}@tagaroa.test`}, ${mfa}, now(), now())`;
  }
  await client`insert into auth.organization (id, name, slug, created_at) values (${id("org")}, 'Org', ${id("org")}, now())`;
  await client`insert into auth.team (id, organization_id, name, created_at) values (${id("team")}, ${id("org")}, 'Team', now())`;
  for (const user of [
    id("ok"),
    id("nomfa"),
    id("offteam"),
    id("orgwide"),
    id("teamless"),
  ]) {
    await client`insert into auth.member (id, user_id, organization_id, role, created_at) values (${`m-${user}`}, ${user}, ${id("org")}, 'member', now())`;
  }
  await client`insert into auth.team_member (id, user_id, team_id) values (${id("tm")}, ${id("ok")}, ${id("team")})`;
  for (const role of ROLES) {
    await client`insert into access_control.access_role (id, key, name, description, archived_at) values (${role}, ${role}, ${role}, 'Fixture', case when ${role === id("archived")} then now() end)`;
  }
  // `plain` grants nothing privileged, so it needs no second factor.
  await client`insert into access_control.access_role_permission (role_id, permission) values (${id("active")}, 'domain:administer'), (${id("archived")}, 'domain:administer')`;

  const grant = (
    name: string,
    user: string,
    role: string,
    team: boolean,
    extra: { expired?: boolean; revoked?: boolean } = {},
  ) =>
    client`insert into access_control.access_assignment (id, role_id, user_id, organization_id, team_id, scope_key, expires_at, revoked_at) values (${id(name)}, ${id(role)}, ${id(user)}, ${id("org")}, ${team ? id("team") : null}, ${team ? id("team") : id("org")}, case when ${extra.expired === true} then timestamp '2000-01-01' end, case when ${extra.revoked === true} then now() end)`;

  await grant("works", "ok", "active", false);
  await grant("works-on-team", "ok", "active", true);
  await grant("unprivileged-without-mfa", "nomfa", "plain", false);
  await grant("revoked", "ok", "archived", true, { revoked: true });
  await grant("archived", "ok", "archived", false, { expired: true });
  await grant("expired", "outsider", "active", false, { expired: true });
  await grant("left-subsidiary", "outsider", "active", true);
  await grant("left-team", "teamless", "active", true);
  await grant("mfa-required", "nomfa", "active", false);
  // Clears every rung but the team: a second factor and the subsidiary.
  await grant("off-team", "offteam", "active", true);
  await grant("org-only", "orgwide", "active", false);
  await grant("outsider-org", "stranger", "active", false);
  await grant("off-team-expired", "offteam", "active", false, {
    expired: true,
  });
  await grant("off-team-revoked", "offteam", "active", false, {
    revoked: true,
  });
  await grant("off-team-archived", "offteam", "archived", false);
});

afterAll(async () => {
  await client`delete from access_control.access_assignment where id like ${`%-${run}`}`;
  await client`delete from access_control.access_role where id in ${client(ROLES)}`;
  await client`delete from auth."user" where id in ${client(USERS)}`;
  await client`delete from auth.organization where id = ${id("org")}`;
  await client.close();
});

const statuses = async (options?: { unrevoked?: boolean }) =>
  Object.fromEntries(
    (await repository.listAssignments(options))
      .filter((row) => row.id.endsWith(`-${run}`))
      .map((row) => [row.id.replace(`-${run}`, ""), row.inactiveReason]),
  );

test("each assignment reports the first reason it no longer works", async () => {
  expect(await statuses()).toEqual({
    archived: "role-archived",
    expired: "expired",
    "left-subsidiary": "left-subsidiary",
    "left-team": "left-team",
    "mfa-required": "mfa-required",
    "off-team": "left-team",
    "off-team-archived": "role-archived",
    "off-team-expired": "expired",
    "off-team-revoked": "revoked",
    "org-only": null,
    "outsider-org": "left-subsidiary",
    revoked: "revoked",
    "unprivileged-without-mfa": null,
    works: null,
    "works-on-team": null,
  });
});

test("an active assignment is exactly one with no inactive reason", async () => {
  const rows = (await repository.listAssignments()).filter((row) =>
    row.id.endsWith(`-${run}`),
  );
  for (const row of rows) expect(row.active).toBe(row.inactiveReason === null);
});

/**
 * `hasEffectivePermission` is what `@RequiresPermission` actually runs. It walks
 * the same rungs as the status list, against the same fixtures.
 */
const allowed = (user: string, team: boolean) =>
  repository.hasEffectivePermission({
    at: new Date(),
    organizationId: id("org"),
    permission: "domain:administer",
    teamId: team ? id("team") : null,
    userId: id(user),
  });

test("a subsidiary-wide grant reaches the subsidiary and every team in it", async () => {
  expect(await allowed("ok", false)).toBe(true);
  expect(await allowed("ok", true)).toBe(true);
  expect(await allowed("orgwide", true)).toBe(true);
});

test("a team grant needs the team, and never reaches the whole subsidiary", async () => {
  expect(await allowed("offteam", true)).toBe(false);
  expect(await allowed("offteam", false)).toBe(false);
});

test("no permission without the subsidiary, a live grant, or a second factor", async () => {
  expect(await allowed("outsider", false)).toBe(false);
  expect(await allowed("outsider", true)).toBe(false);
  expect(await allowed("nomfa", false)).toBe(false);
  expect(await allowed("stranger", false)).toBe(false);
});

test("unrevoked leaves out only the revoked grant", async () => {
  const listed = await statuses({ unrevoked: true });
  expect(Object.keys(listed).sort()).toEqual(
    Object.keys(await statuses())
      .filter((name) => !name.endsWith("revoked"))
      .sort(),
  );
});
