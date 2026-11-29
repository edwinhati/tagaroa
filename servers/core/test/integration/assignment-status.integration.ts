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
const USERS = ["ok", "nomfa", "outsider", "teamless"].map(id);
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
    const mfa = user === id("ok") || user === id("outsider");
    await client`insert into auth."user" (id, name, email, two_factor_enabled, created_at, updated_at) values (${user}, ${user}, ${`${user}@tagaroa.test`}, ${mfa}, now(), now())`;
  }
  await client`insert into auth.organization (id, name, slug, created_at) values (${id("org")}, 'Org', ${id("org")}, now())`;
  await client`insert into auth.team (id, organization_id, name, created_at) values (${id("team")}, ${id("org")}, 'Team', now())`;
  for (const user of [id("ok"), id("nomfa"), id("teamless")]) {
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

test("unrevoked leaves out only the revoked grant", async () => {
  const listed = await statuses({ unrevoked: true });
  expect(Object.keys(listed).sort()).toEqual(
    Object.keys(await statuses())
      .filter((name) => name !== "revoked")
      .sort(),
  );
});
