import { expect, test } from "bun:test";

import {
  DATABASE,
  type Database,
} from "../../src/platform/database/database.module";
import { adminCookie, app, request, serveCore } from "./harness";

serveCore();

/**
 * `docs/agents/authorization.md` for `PUT /netbird/assignments` (ADR 0006): only a
 * super-admin may change network access, and a refused write changes nothing. NetBird
 * is not configured in tests, so even an allowed write is refused before it is saved.
 */
const run = crypto.randomUUID().slice(0, 8);
const org = `org-nb-${run}`;
const assign = (cookie: string | undefined, body: unknown) =>
  request("/api/netbird/assignments", {
    body: JSON.stringify(body),
    headers: cookie ? { cookie } : {},
    method: "PUT",
  });
const saved = async () =>
  (
    await app.get<Database>(DATABASE).$client`
      select count(*)::int as n from netbird.group_assignment where organization_id = ${org}
    `
  )[0].n as number;

test("only a super-admin may assign NetBird groups, and a refusal saves nothing", async () => {
  await app.get<Database>(DATABASE).$client`
    insert into auth.organization (id, name, slug, created_at) values (${org}, 'NetBird', ${org}, now())
  `;
  const body = { groupIds: ["g1"], organizationId: org, teamId: null };

  expect((await assign(undefined, body)).status).toBe(401);
  expect((await assign(await adminCookie("admin"), body)).status).toBe(403);

  const superAdmin = await adminCookie("super-admin");
  expect(
    (await assign(superAdmin, { ...body, organizationId: `missing-${run}` }))
      .status,
  ).toBe(404);
  const unconfigured = await assign(superAdmin, body);
  expect(unconfigured.status).toBe(503);
  expect((await unconfigured.json()).message).toBe(
    "NetBird is not configured.",
  );

  expect(await saved()).toBe(0);
  await app.get<Database>(DATABASE)
    .$client`delete from auth.organization where id = ${org}`;
});

test("an operator reads the status, and it says the sync is off", async () => {
  const response = await request("/api/netbird/status", {
    headers: { cookie: await adminCookie("admin") },
  });
  expect(response.status).toBe(200);
  expect((await response.json()).data).toMatchObject({ configured: false });
  expect((await request("/api/netbird/status")).status).toBe(401);
});

test("only operators read network access, and the groups wait for NetBird", async () => {
  const userId = `nobody-${run}`;
  const paths = {
    assignments: 200,
    groups: 503,
    [`people/${userId}`]: 200,
    status: 200,
  };
  for (const [path, allowed] of Object.entries(paths)) {
    const read = async (cookie?: string) =>
      (
        await request(`/api/netbird/${path}`, {
          headers: cookie ? { cookie } : {},
        })
      ).status;
    expect(await read(), path).toBe(401);
    expect(await read(await adminCookie("user")), path).toBe(403);
    expect(await read(await adminCookie("admin", false)), path).toBe(403);
    expect(await read(await adminCookie("helpdesk")), path).toBe(allowed);
  }
  // Someone with no account is reached by nothing, not an error.
  const answer = await request(`/api/netbird/people/${userId}`, {
    headers: { cookie: await adminCookie("helpdesk") },
  });
  expect((await answer.json()).data).toMatchObject({
    blockedByTagaroa: false,
    grants: [],
  });
});
