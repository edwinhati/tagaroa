import { expect, test } from "bun:test";

import {
  ORG_STRUCTURE,
  type OrgStructure,
} from "../../src/modules/auth/org-structure.facade";
import {
  DATABASE,
  type Database,
} from "../../src/platform/database/database.module";
import { adminCookie, app, request, serveCore } from "./harness";

serveCore();

// Better Auth caps an organization at 100 members unless told otherwise, and a
// subsidiary is a whole operating company, not a customer account.
test("a subsidiary takes a member past Better Auth's default 100", async () => {
  const cookie = await adminCookie("super-admin");
  const send = (path: string, body: unknown) =>
    request(path, {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify(body),
    });
  const subsidiary = await send("/api/auth-management/subsidiaries", {
    name: "QA large",
    slug: `large-${crypto.randomUUID()}`,
  });
  expect(subsidiary.status).toBe(201);
  const organizationId: string = (await subsidiary.json()).data.id;

  // Its creator is the first member; seed the other 100 straight in.
  const sql = app.get<Database>(DATABASE).$client;
  const prefix = `large-${crypto.randomUUID()}`;
  await sql`insert into auth."user" (id, name, email, created_at, updated_at)
    select ${prefix} || '-' || n, 'Seeded ' || n, ${prefix} || '-' || n || '@tagaroa.test', now(), now()
    from generate_series(1, 101) as n`;
  await sql`insert into auth.member (id, user_id, organization_id, role, created_at)
    select ${prefix} || '-member-' || n, ${prefix} || '-' || n, ${organizationId}, 'member', now()
    from generate_series(1, 100) as n`;
  const [{ count }] =
    await sql`select count(*)::int as count from auth.member where organization_id = ${organizationId}`;
  expect(count).toBe(101);

  const added = await send(
    `/api/auth-management/subsidiaries/${organizationId}/members`,
    { userId: `${prefix}-101` },
  );
  expect(added.status).toBe(201);
});

// A person is taken out of a subsidiary's units one by one, and Better Auth reads
// only 100 of them unless told otherwise. One left behind keeps giving access.
test("leaving a subsidiary leaves every unit past Better Auth's default 100", async () => {
  const cookie = await adminCookie("super-admin");
  const subsidiary = await request("/api/auth-management/subsidiaries", {
    method: "POST",
    headers: { cookie },
    body: JSON.stringify({
      name: "QA many units",
      slug: `units-${crypto.randomUUID()}`,
    }),
  });
  expect(subsidiary.status).toBe(201);
  const organizationId: string = (await subsidiary.json()).data.id;

  const sql = app.get<Database>(DATABASE).$client;
  const prefix = `units-${crypto.randomUUID()}`;
  const userId = `${prefix}-person`;
  await sql`insert into auth."user" (id, name, email, created_at, updated_at)
    values (${userId}, 'Seeded', ${`${prefix}@tagaroa.test`}, now(), now())`;
  await sql`insert into auth.member (id, user_id, organization_id, role, created_at)
    values (${`${prefix}-member`}, ${userId}, ${organizationId}, 'member', now())`;
  await sql`insert into auth.team (id, name, organization_id, created_at)
    select ${prefix} || '-' || n, 'Unit ' || n, ${organizationId}, now()
    from generate_series(1, 150) as n`;
  await sql`insert into auth.team_member (id, team_id, user_id, created_at)
    select ${prefix} || '-in-' || n, ${prefix} || '-' || n, ${userId}, now()
    from generate_series(1, 150) as n`;

  const other = await request("/api/auth-management/subsidiaries", {
    method: "POST",
    headers: { cookie },
    body: JSON.stringify({
      name: "QA next",
      slug: `next-${crypto.randomUUID()}`,
    }),
  });
  expect(other.status).toBe(201);

  await app
    .get<OrgStructure>(ORG_STRUCTURE)
    .place(
      userId,
      { organizationId: (await other.json()).data.id, teamId: null },
      { organizationId, teamId: null },
      "the test",
    );

  const [{ count }] =
    await sql`select count(*)::int as count from auth.team_member where user_id = ${userId}`;
  expect(count).toBe(0);
});
