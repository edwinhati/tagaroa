import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";

import { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";

import type { AuditTrail } from "../../src/modules/audit/application/audit.facade";
import { SyncNetworkAccessUseCase } from "../../src/modules/netbird/application/use-cases/sync-network-access.use-case";
import { netbirdDirectory } from "../../src/modules/netbird/infrastructure/netbird/netbird";
import { DrizzleNetworkAccessRepository } from "../../src/modules/netbird/infrastructure/persistence/drizzle/drizzle-network-access.repository";
import type { Database } from "../../src/platform/database/database.module";
import { prepareTestDatabase, testEnv } from "../database";

setDefaultTimeout(60_000);

/**
 * ADR 0006 end to end against a fake NetBird API: a unit's group reaches the units
 * below it, hand-managed groups stay, suspension blocks and restoring unblocks, and
 * a NetBird outage changes nothing.
 */
const run = crypto.randomUUID().slice(0, 8);
const id = (name: string) => `${name}-${run}`;
const email = `ada-${run}@tagaroa.test`;
const nbAda = `nb-ada-${run}`;
// Ada also signs in to NetBird with a NetBird password: a second user, same email.
const nbAdaLocal = `nb-ada-local-${run}`;

interface FakeUser {
  id: string;
  email: string;
  role: string;
  auto_groups: string[];
  is_blocked: boolean;
  is_service_user: boolean;
}
const users: FakeUser[] = [
  {
    auto_groups: ["g-hand"],
    email,
    id: nbAda,
    is_blocked: false,
    is_service_user: false,
    role: "user",
  },
  {
    auto_groups: [],
    email,
    id: nbAdaLocal,
    is_blocked: false,
    is_service_user: false,
    role: "user",
  },
  {
    auto_groups: [],
    email: "",
    id: "nb-svc",
    is_blocked: false,
    is_service_user: true,
    role: "admin",
  },
];
let down = false;
let refuseUpdates = false;
const netbird = Bun.serve({
  port: 0,
  async fetch(request) {
    if (request.headers.get("authorization") !== "Token test-token")
      return new Response(null, { status: 401 });
    if (down) return new Response(null, { status: 503 });
    const path = new URL(request.url).pathname;
    if (path === "/api/groups")
      return Response.json(
        ["g-all", "g-eng", "g-platform", "g-hand"].map((g) => ({
          id: g,
          name: g,
        })),
      );
    if (path === "/api/users")
      return Response.json(users.filter((u) => !u.is_service_user));
    const user = users.find((u) => path === `/api/users/${u.id}`);
    if (user && request.method === "PUT") {
      if (refuseUpdates) return new Response(null, { status: 503 });
      const body = (await request.json()) as Partial<FakeUser>;
      Object.assign(user, {
        auto_groups: body.auto_groups,
        is_blocked: body.is_blocked,
      });
      return Response.json(user);
    }
    return new Response(null, { status: 404 });
  },
});

let client: SQL;
let repository: DrizzleNetworkAccessRepository;
let sync: SyncNetworkAccessUseCase;
const events: string[] = [];
const ada = () => users[0]!;
const adaLocal = () => users[1]!;

beforeAll(async () => {
  await prepareTestDatabase();
  client = new SQL(testEnv.DATABASE_URL);
  repository = new DrizzleNetworkAccessRepository(
    drizzle({ client }) as unknown as Database,
  );
  const audit: AuditTrail = {
    record: async (event) => void events.push(`${event.type} ${event.detail}`),
    recent: async () => [],
  };
  sync = new SyncNetworkAccessUseCase(
    netbirdDirectory({ token: "test-token", url: netbird.url.origin }),
    repository,
    audit,
  );

  await client`insert into auth.organization (id, name, slug, created_at) values (${id("org")}, 'Org', ${id("org")}, now())`;
  await client`insert into auth.organization (id, name, slug, created_at) values (${id("other")}, 'Other', ${id("other")}, now())`;
  await client`insert into auth.team (id, organization_id, name, kind, parent_team_id, created_at) values (${id("eng")}, ${id("org")}, 'Engineering', 'department', null, now())`;
  await client`insert into auth.team (id, organization_id, name, kind, parent_team_id, created_at) values (${id("platform")}, ${id("org")}, 'Platform', 'team', ${id("eng")}, now())`;
  await client`insert into auth."user" (id, name, email, email_verified, two_factor_enabled, created_at, updated_at) values (${id("ada")}, 'Ada', ${email}, true, true, now(), now())`;
  await client`insert into auth.member (id, user_id, organization_id, role, created_at) values (${id("m")}, ${id("ada")}, ${id("org")}, 'member', now())`;
  await client`insert into auth.team_member (id, user_id, team_id) values (${id("tm")}, ${id("ada")}, ${id("platform")})`;

  await repository.replaceAssignments(id("org"), null, ["g-all"]);
  await repository.replaceAssignments(id("org"), id("eng"), ["g-platform"]);
  // Replaces what Engineering gave before.
  await repository.replaceAssignments(id("org"), id("eng"), ["g-eng"]);
});

afterAll(async () => {
  await client`delete from auth."user" where id = ${id("ada")}`;
  await client`delete from netbird.account_link where netbird_user_id in (${nbAda}, ${nbAdaLocal})`;
  await client`delete from auth.organization where id in (${id("org")}, ${id("other")})`;
  await client.close();
  await netbird.stop();
});

test("a scope is a subsidiary, or a unit of that subsidiary only", async () => {
  expect(await repository.scopeExists(id("org"), id("eng"))).toBe(true);
  expect(await repository.scopeExists(id("other"), id("eng"))).toBe(false);
  expect(await repository.scopeExists(id("other"), null)).toBe(true);
});

test("each person is read with their own subsidiaries and units, and nobody else's", async () => {
  const [grace, alan] = [id("grace"), id("alan")];
  try {
    for (const who of [grace, alan])
      await client`insert into auth."user" (id, name, email, email_verified, two_factor_enabled, created_at, updated_at) values (${who}, ${who}, ${`${who}@tagaroa.test`}, true, true, now(), now())`;
    for (const [organizationId, key] of [
      [id("org"), "grace-org"],
      [id("other"), "grace-other"],
    ] as const)
      await client`insert into auth.member (id, user_id, organization_id, role, created_at) values (${id(key)}, ${grace}, ${organizationId}, 'member', now())`;
    for (const [teamId, key] of [
      [id("eng"), "grace-eng"],
      [id("platform"), "grace-platform"],
    ] as const)
      await client`insert into auth.team_member (id, user_id, team_id) values (${id(key)}, ${grace}, ${teamId})`;

    const people = await repository.people();
    const read = (userId: string) => {
      const person = people.find((each) => each.id === userId)!;
      return [person.organizationIds.sort(), person.teamIds.sort()];
    };
    expect(read(grace)).toEqual([
      [id("org"), id("other")].sort(),
      [id("eng"), id("platform")].sort(),
    ]);
    expect(read(id("ada"))).toEqual([[id("org")], [id("platform")]]);
    // In nothing: empty lists, not a missing one.
    expect(read(alan)).toEqual([[], []]);
  } finally {
    await client`delete from auth."user" where id in (${grace}, ${alan})`;
  }
});

test("a first pass links by email and sets the groups the tree calls for", async () => {
  await sync.execute();

  expect(ada().auto_groups.sort()).toEqual(["g-all", "g-eng", "g-hand"]);
  expect(await repository.links()).toContainEqual({
    blocked: false,
    granted: ["g-all", "g-eng"],
    netbirdUserId: nbAda,
    userId: id("ada"),
  });
  expect(events).toContain(`netbird.account.linked NetBird user ${nbAda}`);
  // Two NetBird users, one account: both are linked and both get the groups.
  expect(await repository.links()).toContainEqual({
    blocked: false,
    granted: ["g-all", "g-eng"],
    netbirdUserId: nbAdaLocal,
    userId: id("ada"),
  });
  expect(adaLocal().auto_groups.sort()).toEqual(["g-all", "g-eng"]);
  expect((await repository.status()).succeededAt).toBeInstanceOf(Date);
});

test("suspension blocks, and restoring unblocks", async () => {
  await client`update auth."user" set banned = true where id = ${id("ada")}`;
  await sync.execute();
  expect(ada().is_blocked).toBe(true);
  expect(adaLocal().is_blocked).toBe(true);

  await client`update auth."user" set banned = false where id = ${id("ada")}`;
  await sync.execute();
  expect(ada().is_blocked).toBe(false);
  expect(adaLocal().is_blocked).toBe(false);
});

test("an unblock NetBird refused is tried again, and a hand block after it stays", async () => {
  await client`update auth."user" set banned = true where id = ${id("ada")}`;
  await sync.execute();
  await client`update auth."user" set banned = false where id = ${id("ada")}`;
  refuseUpdates = true;
  // Both of Ada's NetBird users are unblocked, so both are refused.
  await expect(sync.execute()).rejects.toThrow("refused to update 2 users");
  refuseUpdates = false;
  expect(ada().is_blocked).toBe(true);

  await sync.execute();
  expect(ada().is_blocked).toBe(false);
  expect(adaLocal().is_blocked).toBe(false);

  ada().is_blocked = true;
  await sync.execute();
  expect(ada().is_blocked).toBe(true);
  ada().is_blocked = false;
});

test("a timed suspension that ran out does not block", async () => {
  await client`update auth."user" set banned = true, ban_expires = now() - interval '1 day' where id = ${id("ada")}`;
  await sync.execute();
  expect(ada().is_blocked).toBe(false);
  await client`update auth."user" set banned = false, ban_expires = null where id = ${id("ada")}`;
});

test("a group taken off its last unit, or whose unit is deleted, leaves its members", async () => {
  await repository.replaceAssignments(id("org"), id("eng"), ["g-platform"]);
  await sync.execute();
  expect(ada().auto_groups.sort()).toEqual(["g-all", "g-hand", "g-platform"]);

  await client`insert into auth.team (id, organization_id, name, kind, created_at) values (${id("gone")}, ${id("org")}, 'Gone', 'team', now())`;
  await client`insert into auth.team_member (id, user_id, team_id) values (${id("gone-tm")}, ${id("ada")}, ${id("gone")})`;
  await repository.replaceAssignments(id("org"), id("eng"), []);
  await repository.replaceAssignments(id("org"), id("gone"), ["g-eng"]);
  await sync.execute();
  expect(ada().auto_groups.sort()).toEqual(["g-all", "g-eng", "g-hand"]);

  await client`delete from auth.team where id = ${id("gone")}`;
  await sync.execute();
  expect(ada().auto_groups.sort()).toEqual(["g-all", "g-hand"]);

  await repository.replaceAssignments(id("org"), id("eng"), ["g-eng"]);
  await sync.execute();
});

test("two replaces at once leave one choice, not both", async () => {
  for (let round = 0; round < 10; round += 1) {
    await Promise.all([
      repository.replaceAssignments(id("other"), null, ["g-eng"]),
      repository.replaceAssignments(id("other"), null, ["g-platform"]),
    ]);
    const left = (await repository.assignments()).filter(
      (each) => each.organizationId === id("other"),
    );
    expect(left).toHaveLength(1);
  }
  await repository.replaceAssignments(id("other"), null, []);
});

test("an outage changes nothing and is shown as the last failure", async () => {
  const before = structuredClone(ada());
  await client`delete from auth.team_member where id = ${id("tm")}`;
  down = true;
  await expect(sync.execute()).rejects.toThrow("NetBird answered 503");
  down = false;

  expect(ada()).toEqual(before);
  expect((await repository.status()).failure).toMatch(
    /^NetBird answered 503 for \/api\/(groups|users)/,
  );

  // Back up: leaving the unit takes its group away, the subsidiary's stays.
  await sync.execute();
  expect(ada().auto_groups.sort()).toEqual(["g-all", "g-hand"]);
});

test("deleting the account blocks its NetBird user for good and strips managed groups", async () => {
  await client`delete from auth."user" where id = ${id("ada")}`;
  await sync.execute();

  expect(ada()).toMatchObject({ auto_groups: ["g-hand"], is_blocked: true });
  expect(adaLocal()).toMatchObject({ auto_groups: [], is_blocked: true });
  expect(await repository.links()).toContainEqual({
    blocked: true,
    granted: ["g-all"],
    netbirdUserId: nbAda,
    userId: null,
  });
});
