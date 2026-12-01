import { expect, test } from "bun:test";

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
