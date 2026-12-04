import { expect, test } from "bun:test";

import {
  DATABASE,
  type Database,
} from "../../src/platform/database/database.module";
import {
  adminCookie,
  app,
  bearerOf,
  impersonationCookie,
  issueAccount,
  request,
  serveCore,
  sessionCookie,
  sessionUserId,
  signIn,
  userIdOf,
} from "./harness";

serveCore();

test("administration read and write endpoints enforce identity roles and MFA", async () => {
  for (const [role, readAllowed, writeAllowed] of [
    ["user", false, false],
    ["helpdesk", true, false],
    ["access-reviewer", true, false],
    ["admin", true, true],
    ["super-admin", true, true],
  ] as const) {
    const cookie = await adminCookie(role);
    expect(
      (await request("/api/directory", { headers: { cookie } })).status,
    ).toBe(readAllowed ? 200 : 403);
    const write = await request(
      `/api/directory/positions/group/missing-${crypto.randomUUID()}`,
      {
        method: "PUT",
        headers: { cookie },
        body: JSON.stringify({ title: "QA title" }),
      },
    );
    expect(write.status).toBe(writeAllowed ? 404 : 403);
  }
  const withoutMfa = await adminCookie("admin", false);
  const denied = await request("/api/directory", {
    headers: { cookie: withoutMfa },
  });
  expect(denied.status).toBe(403);
  expect((await denied.json()).code).toBe("PRIVILEGED_TWO_FACTOR_REQUIRED");
});

test("super-admin impersonation restores the operator and deletion removes access", async () => {
  const issued = await issueAccount("issued-password-12");
  const initial = await signIn(issued.email, issued.password);
  const userId = (await initial.json()).user.id;
  const changed = await request("/api/auth/change-password", {
    method: "POST",
    headers: { cookie: sessionCookie(initial)! },
    body: JSON.stringify({
      currentPassword: issued.password,
      newPassword: "private-password-12",
      revokeOtherSessions: true,
    }),
  });
  expect(changed.status).toBe(200);
  const operatorCookie = await adminCookie("super-admin");
  const operator = await (
    await request("/api/auth/get-session", {
      headers: { cookie: operatorCookie },
    })
  ).json();
  const impersonated = await request("/api/auth/admin/impersonate-user", {
    method: "POST",
    headers: { cookie: operatorCookie },
    body: JSON.stringify({ userId }),
  });
  expect(impersonated.status).toBe(200);
  const cookieJar = new Map(
    impersonated.headers.getSetCookie().map((value) => {
      const cookie = value.split(";", 1)[0]!;
      const separator = cookie.indexOf("=");
      return [cookie.slice(0, separator), cookie.slice(separator + 1)] as const;
    }),
  );
  const cookies = [...cookieJar]
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
  const session = await (
    await request("/api/auth/get-session", { headers: { cookie: cookies } })
  ).json();
  expect(session.user.id).toBe(userId);
  expect(session.session.impersonatedBy).toBe(operator.user.id);
  const impersonationEvents = await app.get<Database>(DATABASE).$client`
    select actor_id from directory.auth_audit_event where target_user_id = ${userId} and type = 'user.impersonated'
  `;
  expect(
    impersonationEvents.map((event: { actor_id: string }) => event.actor_id),
  ).toContain(operator.user.id);
  const stopped = await request("/api/auth/admin/stop-impersonating", {
    method: "POST",
    headers: { cookie: cookies },
    body: "{}",
  });
  expect(stopped.status).toBe(200);
  const restoredCookie = sessionCookie(stopped)!;
  expect(
    (
      await (
        await request("/api/auth/get-session", {
          headers: { cookie: restoredCookie },
        })
      ).json()
    ).user.id,
  ).toBe(operator.user.id);
  const deleted = await request("/api/auth/admin/remove-user", {
    method: "POST",
    headers: { cookie: restoredCookie },
    body: JSON.stringify({ userId }),
  });
  expect(deleted.status).toBe(200);
  expect((await signIn(issued.email, "private-password-12")).status).toBe(401);
});

test("password recovery, impersonation and deletion reject stale operator sessions", async () => {
  const cookie = await adminCookie("super-admin");
  const current = await (
    await request("/api/auth/get-session", { headers: { cookie } })
  ).json();
  const employee = await issueAccount("RecoveryGuardPassword123!");
  const target = await (await signIn(employee.email, employee.password)).json();
  await app.get<Database>(DATABASE)
    .$client`update auth.session set created_at = now() - interval '16 minutes' where id = ${current.session.id}`;
  for (const path of ["set-user-password", "impersonate-user", "remove-user"]) {
    const response = await request(`/api/auth/admin/${path}`, {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify({
        userId: target.user.id,
        newPassword: "ReplacementPassword123!",
      }),
    });
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe("SESSION_NOT_FRESH");
  }
  expect((await signIn(employee.email, employee.password)).status).toBe(200);
});

test("a stale operator cannot grant a privileged role through create-user data", async () => {
  const cookie = await adminCookie("super-admin");
  const current = await (
    await request("/api/auth/get-session", { headers: { cookie } })
  ).json();
  await app.get<Database>(DATABASE)
    .$client`update auth.session set created_at = now() - interval '16 minutes' where id = ${current.session.id}`;
  const email = `employee-${crypto.randomUUID()}@tagaroa.test`;
  // Better Auth reads the role from `role ?? data.role`; the policy must too.
  const response = await request("/api/auth/admin/create-user", {
    method: "POST",
    headers: { cookie },
    body: JSON.stringify({
      email,
      name: "Stale Grant",
      password: "StaleGrantPassword123!",
      data: { personalEmail: `personal.${email}`, role: "admin" },
    }),
  });
  expect(response.status).toBe(403);
  expect((await response.json()).code).toBe("SESSION_NOT_FRESH");
});

test("only a super-admin grants a privileged role, wherever the write names it", async () => {
  const cookie = await adminCookie("admin");
  const employee = await issueAccount("PrivilegeGrantPassword123!");
  const target = await (await signIn(employee.email, employee.password)).json();
  const email = `employee-${crypto.randomUUID()}@tagaroa.test`;
  const issued = {
    email,
    name: "Privileged Grant",
    password: "PrivilegedGrantPassword123!",
  };
  for (const [path, body] of [
    ["set-role", { userId: target.user.id, role: "admin" }],
    ["set-role", { userId: target.user.id, role: ["user", "helpdesk"] }],
    ["update-user", { userId: target.user.id, data: { role: "admin" } }],
    [
      "create-user",
      { ...issued, role: "admin", data: { personalEmail: `p.${email}` } },
    ],
    [
      "create-user",
      { ...issued, data: { personalEmail: `p.${email}`, role: "admin" } },
    ],
  ] as const) {
    const response = await request(`/api/auth/admin/${path}`, {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe("SUPER_ADMIN_REQUIRED");
  }
  const sql = app.get<Database>(DATABASE).$client;
  const [row] =
    await sql`select role from auth."user" where id = ${target.user.id}`;
  expect(row.role).toBe("user");
  expect(
    await sql`select 1 from auth."user" where email = ${email}`,
  ).toHaveLength(0);
});

test("offboarding atomically suspends identity and removes memberships, sessions and business grants", async () => {
  const cookie = await adminCookie("super-admin");
  const targetCookie = await adminCookie("user");
  const person = await (
    await request("/api/auth/get-session", {
      headers: { cookie: targetCookie },
    })
  ).json();
  const send = (path: string, body: unknown) =>
    request(path, {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify(body),
    });
  const subsidiary = await send("/api/auth-management/subsidiaries", {
    name: "Offboard scope",
    slug: `offboard-${crypto.randomUUID()}`,
  });
  const organizationId = (await subsidiary.json()).data.id;
  expect(
    (
      await send(
        `/api/auth-management/subsidiaries/${organizationId}/members`,
        { userId: person.user.id },
      )
    ).status,
  ).toBe(201);
  const grant = await send("/api/access-control/assignments", {
    userId: person.user.id,
    organizationId,
    scope: "subsidiary",
    roleId: "system-domain-administrator",
  });
  expect(grant.status).toBe(201);
  const assignmentId = (await grant.json()).data.id;
  const offboard = `/api/auth-management/users/${person.user.id}/offboard`;
  expect(
    (await send(offboard, { reason: "HR authorized departure; case OFF-123" }))
      .status,
  ).toBe(201);
  expect(
    (await send(offboard, { reason: "HR authorized departure; case OFF-123" }))
      .status,
  ).toBe(201);
  const sql = app.get<Database>(DATABASE).$client;
  const [stored] =
    await sql`select banned, role from auth."user" where id = ${person.user.id}`;
  expect(stored.banned).toBe(true);
  expect(stored.role).toBe("user");
  expect(
    await sql`select id from auth.member where user_id = ${person.user.id}`,
  ).toHaveLength(0);
  expect(
    await sql`select id from auth.session where user_id = ${person.user.id}`,
  ).toHaveLength(0);
  const [assignment] =
    await sql`select revoked_at from access_control.access_assignment where id = ${assignmentId}`;
  expect(assignment.revoked_at).not.toBeNull();
});

test("subsidiary ownership cannot bypass group identity policy and temporary operators cannot use native admin routes", async () => {
  const cookie = await adminCookie("super-admin");
  const me = await (
    await request("/api/auth/get-session", { headers: { cookie } })
  ).json();
  const created = await request("/api/auth-management/subsidiaries", {
    method: "POST",
    headers: { cookie },
    body: JSON.stringify({
      name: "Owner policy",
      slug: `owner-policy-${crypto.randomUUID()}`,
    }),
  });
  expect(created.status).toBe(201);
  const organizationId = (await created.json()).data.id;
  const sql = app.get<Database>(DATABASE).$client;
  await sql`update auth."user" set role = 'user' where id = ${me.user.id}`;
  const denied = await request("/api/auth/organization/create-team", {
    method: "POST",
    headers: { cookie },
    body: JSON.stringify({ organizationId, name: "Unauthorized team" }),
  });
  expect(denied.status).toBe(403);
  expect((await denied.json()).code).toBe("IDENTITY_ADMIN_REQUIRED");
  expect(
    (
      await request("/api/auth/organization/list-user-teams", {
        headers: { cookie },
      })
    ).status,
  ).toBe(200);
  await sql`update auth."user" set role = 'super-admin', must_change_password = true where id = ${me.user.id}`;
  for (const path of [
    "/api/auth/admin/list-users",
    "/api/auth/organization/list-user-teams",
  ]) {
    const response = await request(path, { headers: { cookie } });
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe("MUST_CHANGE_PASSWORD");
  }
});

test("an impersonated session cannot review, grant or change roles as its target", async () => {
  const operatorCookie = await adminCookie("super-admin");
  const send = (path: string, body: unknown, cookie = operatorCookie) =>
    request(path, {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify(body),
    });
  const sessionOf = async (cookie: string) =>
    (await request("/api/auth/get-session", { headers: { cookie } })).json();
  const operator = await sessionOf(operatorCookie);
  const subsidiary = await send("/api/auth-management/subsidiaries", {
    name: "Impersonation scope",
    slug: `impersonation-${crypto.randomUUID()}`,
  });
  expect(subsidiary.status).toBe(201);
  const assignment = await send("/api/access-control/assignments", {
    organizationId: (await subsidiary.json()).data.id,
    scope: "subsidiary",
    roleId: "system-domain-administrator",
    userId: operator.user.id,
  });
  expect(assignment.status).toBe(201);
  const assignmentId = (await assignment.json()).data.id;
  const reviewer = await sessionOf(await adminCookie("access-reviewer"));
  const employee = await sessionOf(await adminCookie("user"));

  const impersonated = await send("/api/auth/admin/impersonate-user", {
    userId: reviewer.user.id,
  });
  expect(impersonated.status).toBe(200);
  const cookie = [
    ...new Map(
      impersonated.headers.getSetCookie().map((value) => {
        const pair = value.split(";", 1)[0]!;
        return [pair.slice(0, pair.indexOf("=")), pair] as const;
      }),
    ).values(),
  ].join("; ");
  const session = await sessionOf(cookie);
  expect(session.user.id).toBe(reviewer.user.id);
  expect(session.session.impersonatedBy).toBe(operator.user.id);

  const subject = (
    await (
      await request("/api/access-control/reviews", {
        headers: { cookie: operatorCookie },
      })
    ).json()
  ).data.find((row: { id: string }) => row.id === assignmentId);
  for (const [path, body] of [
    [
      `/api/access-control/reviews/assignment/${assignmentId}`,
      {
        decision: "confirmed",
        note: "Manager confirmed responsibility in case 123",
        snapshot: subject.snapshot,
      },
    ],
    [`/api/directory/access-reviews/${operator.user.id}`, {}],
    ["/api/auth/admin/set-role", { userId: employee.user.id, role: "admin" }],
  ] as const) {
    const response = await send(path, body, cookie);
    expect(response.status).toBe(403);
  }

  const sql = app.get<Database>(DATABASE).$client;
  expect(
    await sql`select 1 from access_control.access_review where subject_id = ${assignmentId}`,
  ).toHaveLength(0);
  expect(
    await sql`select 1 from directory.privileged_access_review where user_id = ${operator.user.id}`,
  ).toHaveLength(0);
  const [target] =
    await sql`select role from auth."user" where id = ${employee.user.id}`;
  expect(target.role).toBe("user");
});

test("a bearer token meets the same administration policy as the session cookie", async () => {
  const targetId = await sessionUserId(await adminCookie("super-admin"));
  // Another active super-admin, so the last-one rule is not what refuses this.
  await adminCookie("super-admin");
  const cases = [
    {
      cookie: await adminCookie("admin"),
      init: { method: "POST", body: JSON.stringify({ userId: targetId }) },
      path: "/api/auth/admin/ban-user",
      code: "PRIVILEGED_TARGET_REQUIRES_SUPER_ADMIN",
    },
    {
      cookie: await adminCookie("admin", false),
      init: {},
      path: "/api/auth/admin/list-users",
      code: "PRIVILEGED_TWO_FACTOR_REQUIRED",
    },
  ];
  for (const { cookie, init, path, code } of cases) {
    const sent: Record<string, string>[] = [
      { cookie },
      { authorization: bearerOf(cookie) },
    ];
    for (const headers of sent) {
      const response = await request(path, { ...init, headers });
      expect(response.status).toBe(403);
      expect((await response.json()).code).toBe(code);
    }
  }
  const [target] = await app.get<Database>(DATABASE).$client`
    select banned from auth."user" where id = ${targetId}`;
  expect(target.banned).not.toBe(true);
});

test("a bearer header Better Auth ignores cannot stand in for the cookie's session", async () => {
  const targetId = await sessionUserId(await adminCookie("super-admin"));
  await adminCookie("super-admin");
  // A dotted token whose signature fails: bearer leaves the cookie in charge.
  const forged = await request("/api/auth/admin/ban-user", {
    method: "POST",
    headers: {
      authorization: "Bearer forged.signature",
      cookie: await adminCookie("admin"),
    },
    body: JSON.stringify({ userId: targetId }),
  });
  expect(forged.status).toBe(403);
  expect((await forged.json()).code).toBe(
    "PRIVILEGED_TARGET_REQUIRES_SUPER_ADMIN",
  );
  const [target] = await app.get<Database>(DATABASE).$client`
    select banned from auth."user" where id = ${targetId}`;
  expect(target.banned).not.toBe(true);

  // Bearer reads only "Bearer " with a space, so a tab leaves the cookie in
  // charge too, and create-user re-reads its session from the cookie.
  const email = `employee-${crypto.randomUUID()}@tagaroa.test`;
  const tabbed = await request("/api/auth/admin/create-user", {
    method: "POST",
    headers: {
      authorization: bearerOf(await adminCookie("admin")).replace(" ", "\t"),
      cookie: await adminCookie("admin", false),
    },
    body: JSON.stringify({
      email,
      name: "Tabbed Bearer",
      password: "TabbedBearerPassword123!",
      data: { personalEmail: `personal.${email}` },
    }),
  });
  expect(tabbed.status).toBe(403);
  expect((await tabbed.json()).code).toBe("PRIVILEGED_TWO_FACTOR_REQUIRED");
  expect(
    await app.get<Database>(DATABASE).$client`
      select 1 from auth."user" where email = ${email}`,
  ).toHaveLength(0);
});

test("an impersonated session reads but writes nothing outside the auth routes", async () => {
  const operatorCookie = await adminCookie("super-admin");
  const subsidiary = await request("/api/auth-management/subsidiaries", {
    method: "POST",
    headers: { cookie: operatorCookie },
    body: JSON.stringify({
      name: "Impersonation guard",
      slug: `impersonation-${crypto.randomUUID()}`,
    }),
  });
  const organizationId = (await subsidiary.json()).data.id;
  const targetId = await sessionUserId(await adminCookie("admin"));
  const impersonated = await request("/api/auth/admin/impersonate-user", {
    method: "POST",
    headers: { cookie: operatorCookie },
    body: JSON.stringify({ userId: targetId }),
  });
  expect(impersonated.status).toBe(200);
  const cookie = impersonationCookie(impersonated);

  expect(
    (await request("/api/directory", { headers: { cookie } })).status,
  ).toBe(200);
  const team = await request(
    `/api/auth-management/subsidiaries/${organizationId}/teams`,
    {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify({ name: "Made while impersonating" }),
    },
  );
  expect(team.status).toBe(403);
  expect((await team.json()).code).toBe("IMPERSONATED_SESSION");
  expect(
    await app.get<Database>(DATABASE).$client`
      select 1 from auth.team where organization_id = ${organizationId}`,
  ).toHaveLength(0);
});

test("an impersonated session cannot write to the person's own account", async () => {
  const held = await adminCookie("user", false);
  const personId = await sessionUserId(held);
  const impersonated = await request("/api/auth/admin/impersonate-user", {
    method: "POST",
    headers: { cookie: await adminCookie("super-admin") },
    body: JSON.stringify({ userId: personId }),
  });
  expect(impersonated.status).toBe(200);
  const cookie = impersonationCookie(impersonated);

  // Each signs as the person, and a passkey would outlive the impersonation.
  for (const [path, body] of [
    ["/update-user", { name: "Renamed by an operator" }],
    ["/passkey/verify-registration", { response: {} }],
    ["/passkey/delete-passkey", { id: "any" }],
    ["/two-factor/enable", { password: "guess-guess-guess" }],
    [
      "/change-password",
      { currentPassword: "guess-guess-guess", newPassword: "Chosen-By-Them-1" },
    ],
    ["/revoke-other-sessions", {}],
    ["/revoke-sessions", {}],
    ["/oauth2/consent", { accept: true, oauth_query: "a=b" }],
  ] as const) {
    // With the cookie, and with the bearer token it carries.
    for (const headers of [
      { cookie },
      { authorization: bearerOf(cookie) },
    ] as Record<string, string>[]) {
      const response = await request(`/api/auth${path}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
      expect([path, response.status]).toEqual([path, 403]);
      expect((await response.json()).code).toBe("IMPERSONATED_SESSION");
    }
  }
  const [person] = await app.get<Database>(DATABASE).$client`
    select name from auth."user" where id = ${personId}`;
  expect(person.name).toBe("Integration Admin");
  const stillHeld = await request("/api/auth/get-session", {
    headers: { cookie: held },
  });
  expect((await stillHeld.json())?.user.id).toBe(personId);

  // The way out stays open, and the person's own session still writes.
  const renamed = await request("/api/auth/update-user", {
    method: "POST",
    headers: { cookie: held },
    body: JSON.stringify({ name: "Renamed by themselves" }),
  });
  expect(renamed.status).toBe(200);
  const signedOut = await request("/api/auth/sign-out", {
    method: "POST",
    headers: { cookie },
    body: "{}",
  });
  expect(signedOut.status).toBe(200);
  const ended = await request("/api/auth/get-session", { headers: { cookie } });
  expect(await ended.json()).toBeNull();
});

const impersonate = async (userId: string): Promise<string> => {
  const impersonated = await request("/api/auth/admin/impersonate-user", {
    method: "POST",
    headers: { cookie: await adminCookie("super-admin") },
    body: JSON.stringify({ userId }),
  });
  expect(impersonated.status).toBe(200);
  return impersonationCookie(impersonated);
};

test("an impersonated session cannot leave a subsidiary or change one", async () => {
  const targetId = await sessionUserId(await adminCookie("user", false));
  const organizationId = `org-${crypto.randomUUID()}`;
  const sql = app.get<Database>(DATABASE).$client;
  await sql`
    insert into auth.organization (id, name, slug, created_at)
    values (${organizationId}, 'Impersonation', ${organizationId}, now())`;
  await sql`
    insert into auth.member (id, user_id, organization_id, role, created_at)
    values (${crypto.randomUUID()}, ${targetId}, ${organizationId}, 'member', now())`;
  const cookie = await impersonate(targetId);

  // Leaving needs no admin role, so only the impersonation itself stops it.
  for (const [path, body] of [
    ["leave", { organizationId }],
    ["update", { data: { name: "Renamed" }, organizationId }],
  ] as const) {
    const response = await request(`/api/auth/organization/${path}`, {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify(body),
    });
    expect([path, response.status]).toEqual([path, 403]);
    expect((await response.json()).code).toBe("IMPERSONATED_SESSION");
  }
  expect(
    await sql`
      select 1 from auth.member
      where organization_id = ${organizationId} and user_id = ${targetId}`,
  ).toHaveLength(1);
});

test("an impersonated session can sign in as someone else", async () => {
  const employee = await issueAccount("issued-password-12");
  const targetId = await sessionUserId(await adminCookie("user", false));
  const signedIn = await request("/api/auth/sign-in/email", {
    method: "POST",
    headers: { cookie: await impersonate(targetId) },
    body: JSON.stringify(employee),
  });
  expect(signedIn.status).toBe(200);
  expect((await signedIn.json()).user.email).toBe(employee.email);
});

test("impersonation ends whatever its target still has to set up", async () => {
  const issued = await issueAccount("issued-password-12");
  for (const targetId of [
    // Still on a temporary password.
    await userIdOf(issued.email),
    // Privileged, without a second factor.
    await sessionUserId(await adminCookie("admin", false)),
  ]) {
    const cookie = await impersonate(targetId);
    const stopped = await request("/api/auth/admin/stop-impersonating", {
      method: "POST",
      headers: { cookie },
      body: "{}",
    });
    expect(stopped.status).toBe(200);
    const ended = await request("/api/auth/get-session", {
      headers: { cookie },
    });
    expect(await ended.json()).toBeNull();
  }
});

test("impersonating someone at the session cap ends none of their sessions", async () => {
  const first = await adminCookie("user", false);
  const personId = await sessionUserId(first);
  const held = [
    first,
    await adminCookie("user", false, personId),
    await adminCookie("user", false, personId),
  ];
  const impersonated = await request("/api/auth/admin/impersonate-user", {
    method: "POST",
    headers: { cookie: await adminCookie("super-admin") },
    body: JSON.stringify({ userId: personId }),
  });
  expect(impersonated.status).toBe(200);
  for (const cookie of held) {
    const session = await (
      await request("/api/auth/get-session", { headers: { cookie } })
    ).json();
    expect(session?.user.id).toBe(personId);
  }
});

test("an impersonation is not shown as the person signing in or being active", async () => {
  const employee = await issueAccount("impersonated-activity-12");
  const userId = await userIdOf(employee.email);
  const operator = await adminCookie("super-admin");
  const impersonated = await request("/api/auth/admin/impersonate-user", {
    method: "POST",
    headers: { cookie: operator },
    body: JSON.stringify({ userId }),
  });
  expect(impersonated.status).toBe(200);

  const dashboard = await request(
    "/api/directory/dashboard?eventsLimit=100&peopleLimit=100",
    { headers: { cookie: operator } },
  );
  const { data } = await dashboard.json();
  expect(
    data.events.data
      .filter((event: { target: string }) => event.target === employee.email)
      .map((event: { type: string }) => event.type),
  ).toEqual(["user.impersonated", "user.created"]);
  let seen = data.people;
  let person;
  while (
    !(person = seen.data.find(
      (row: { userId: string }) => row.userId === userId,
    ))
  ) {
    const next = await request(seen.links.next, {
      headers: { cookie: operator },
    });
    seen = (await next.json()).data.people;
  }
  expect(person).toMatchObject({ activeSessions: 0, lastActiveAt: null });
});

test("an operator who loses their authority stops acting as anyone", async () => {
  const sql = app.get<Database>(DATABASE).$client;
  const post = (path: string, body: unknown, cookie: string) =>
    request(path, {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify(body),
    });
  const personOf = async (cookie: string): Promise<string | undefined> =>
    (
      await (
        await request("/api/auth/get-session", { headers: { cookie } })
      ).json()
    )?.user.id;
  const impersonate = async () => {
    const operatorCookie = await adminCookie("super-admin");
    const employee = await issueAccount("ImpersonatedPassword123!");
    const employeeId = await userIdOf(employee.email);
    await sql`update auth."user" set must_change_password = false where id = ${employeeId}`;
    const started = await post(
      "/api/auth/admin/impersonate-user",
      { userId: employeeId },
      operatorCookie,
    );
    expect(started.status).toBe(200);
    const cookie = impersonationCookie(started);
    expect(await personOf(cookie)).toBe(employeeId);
    return {
      cookie,
      employee,
      employeeId,
      operatorId: await sessionUserId(operatorCookie),
    };
  };
  const other = await adminCookie("super-admin");

  for (const [path, body] of [
    ["/api/auth/admin/ban-user", {}],
    ["/api/auth/admin/remove-user", {}],
    ["/api/auth/admin/revoke-user-sessions", {}],
    [
      "/api/auth/admin/set-user-password",
      { newPassword: "ReissuedPassword123!" },
    ],
    ["/api/auth/admin/set-role", { role: "admin" }],
    ["/api/auth/admin/update-user", { data: { role: "user" } }],
  ] as const) {
    const { cookie, operatorId } = await impersonate();
    const ended = await post(path, { ...body, userId: operatorId }, other);
    expect(ended.status, path).toBe(200);
    expect(await personOf(cookie), path).toBeUndefined();
    expect(
      (await request("/api/directory/me", { headers: { cookie } })).status,
      path,
    ).toBe(401);
  }

  const offboarded = await impersonate();
  // The person impersonated keeps the session they signed in to themselves.
  const ownCookie = sessionCookie(
    await signIn(offboarded.employee.email, "ImpersonatedPassword123!"),
  )!;
  const left = await post(
    `/api/auth-management/users/${offboarded.operatorId}/offboard`,
    { reason: "Left the company, case 12345" },
    other,
  );
  expect(left.status).toBe(201);
  expect(await personOf(offboarded.cookie)).toBeUndefined();
  expect(await personOf(ownCookie)).toBe(offboarded.employeeId);

  // An edit that keeps the role, and a refused one, end nothing.
  const kept = await impersonate();
  for (const [body, status] of [
    [{ data: { name: "Renamed Operator" }, userId: kept.operatorId }, 200],
    [{ data: { role: "user" }, userId: kept.operatorId }, 403],
  ] as const) {
    const cookie = status === 200 ? other : await adminCookie("admin");
    const answered = await post("/api/auth/admin/update-user", body, cookie);
    expect(answered.status).toBe(status);
    expect(await personOf(kept.cookie)).toBe(kept.employeeId);
  }
});

test("a person search ignores case and takes % and _ as written", async () => {
  const cookie = await adminCookie("super-admin");
  const sql = app.get<Database>(DATABASE).$client;
  const tag = crypto.randomUUID().slice(0, 8);
  const now = new Date();
  for (const [name, email] of [
    [`Zed_${tag} Person`, `zed_${tag}@tagaroa.test`],
    [`ZedX${tag} Person`, `zedx${tag}@tagaroa.test`],
  ])
    await sql`insert into auth."user" (id, name, email, created_at, updated_at) values (${crypto.randomUUID()}, ${name}, ${email}, ${now}, ${now})`;
  const found = async (field: "email" | "name", value: string) => {
    const query = new URLSearchParams({
      searchField: field,
      searchOperator: "contains",
      searchValue: value,
    });
    const answer = await request(`/api/auth/admin/list-users?${query}`, {
      headers: { cookie },
    });
    const { total, users } = await answer.json();
    expect(users).toHaveLength(total);
    return users.map((user: { email: string }) => user.email).sort();
  };

  expect(await found("name", `zedx${tag} PERSON`)).toEqual([
    `zedx${tag}@tagaroa.test`,
  ]);
  expect(await found("email", `ZEDX${tag}@`)).toEqual([
    `zedx${tag}@tagaroa.test`,
  ]);
  expect(await found("email", `zed_${tag}@`)).toEqual([
    `zed_${tag}@tagaroa.test`,
  ]);
  expect(await found("name", `zed%${tag}`)).toEqual([]);
});

// Nearly everyone has the same role, and many names repeat, so the sort alone
// leaves Postgres free to give a person to two pages and another to none.
test("paging through people shows each of them exactly once", async () => {
  const cookie = await adminCookie("super-admin");
  const sql = app.get<Database>(DATABASE).$client;
  const tag = crypto.randomUUID();
  const now = new Date();
  const ids = Array.from({ length: 60 }, () => crypto.randomUUID());
  for (const id of ids)
    await sql`insert into auth."user" (id, name, email, role, created_at, updated_at) values (${id}, ${`Same Name ${tag}`}, ${`${id}@tagaroa.test`}, 'user', ${now}, ${now})`;
  for (const sortBy of ["role", "name"])
    for (const sortDirection of ["asc", "desc"]) {
      const seen: string[] = [];
      for (let offset = 0; offset < ids.length; offset += 7) {
        const query = new URLSearchParams({
          limit: "7",
          offset: String(offset),
          searchField: "name",
          searchOperator: "contains",
          searchValue: tag,
          sortBy,
          sortDirection,
        });
        const answer = await request(`/api/auth/admin/list-users?${query}`, {
          headers: { cookie },
        });
        const { users } = await answer.json();
        seen.push(...users.map((user: { id: string }) => user.id));
      }
      expect(seen.sort()).toEqual([...ids].sort());
    }
});

// Better Auth turns a body's `userId` into text, so `["<id>"]` names the same
// person as "<id>" to the endpoint and nobody to a check that expects text.
test("an id that is not text reaches no admin or organization route", async () => {
  const client = app.get<Database>(DATABASE).$client;
  const target = await sessionUserId(await adminCookie("super-admin"));
  const employee = await issueAccount("NotTextPassword123!");
  const employeeId = await userIdOf(employee.email);
  const helpdesk = await adminCookie("helpdesk");
  const administrator = await adminCookie("admin");
  const superAdmin = await adminCookie("super-admin");
  for (const [path, cookie, body] of [
    [
      "admin/set-user-password",
      helpdesk,
      { newPassword: "TakenOverPassword123!", userId: [target] },
    ],
    ["admin/revoke-user-sessions", helpdesk, { userId: [target] }],
    ["admin/list-user-sessions", helpdesk, { userId: [[target]] }],
    ["admin/ban-user", administrator, { userId: [target] }],
    [
      "admin/update-user",
      administrator,
      { data: { email: "taken@tagaroa.test" }, userId: [target] },
    ],
    // A super-admin may do it, but not past the trail and the ended sessions.
    ["admin/ban-user", superAdmin, { userId: [employeeId] }],
    ["admin/set-role", superAdmin, { role: "user", userId: [target] }],
    [
      "organization/add-team-member",
      administrator,
      { teamId: "team", userId: [employeeId] },
    ],
    // The same gap in the one address the policy compares.
    [
      "admin/update-user",
      administrator,
      {
        data: {
          email: [`personal.${employee.email}`],
          personalEmail: `personal.${employee.email}`,
        },
        userId: employeeId,
      },
    ],
    // A null name is refused by the column, which answered 500.
    [
      "admin/update-user",
      administrator,
      { data: { name: null }, userId: employeeId },
    ],
  ] as const) {
    const response = await request(`/api/auth/${path}`, {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify(body),
    });
    expect({ path, status: response.status }).toEqual({ path, status: 400 });
    expect((await response.json()).code).toBe("INVALID_REQUEST_VALUE");
  }
  const [unchanged] = await client`
    select u.role, u.banned, u.email,
      (select count(*)::int from auth.session s where s.user_id = u.id) as sessions,
      (select count(*)::int from auth.account a where a.user_id = u.id) as accounts
    from auth."user" u where u.id = ${target}`;
  expect(unchanged).toMatchObject({
    accounts: 0,
    role: "super-admin",
    sessions: 1,
  });
  expect(unchanged.banned ?? false).toBe(false);
  expect(unchanged.email).not.toBe("taken@tagaroa.test");
});

test("leaving a subsidiary is recorded as the person's own act", async () => {
  const client = app.get<Database>(DATABASE).$client;
  const superAdmin = await adminCookie("super-admin");
  const post = (path: string, cookie: string, body: unknown) =>
    request(path, {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify(body),
    });
  const created = await post("/api/auth-management/subsidiaries", superAdmin, {
    name: "Leaving",
    slug: `leaving-${crypto.randomUUID()}`,
  });
  expect(created.status).toBe(201);
  const organizationId = (await created.json()).data.id;
  const employee = await issueAccount("LeavingPassword123!");
  const userId = await userIdOf(employee.email);
  await client`update auth."user" set must_change_password = false where id = ${userId}`;
  expect(
    (
      await post(
        `/api/auth-management/subsidiaries/${organizationId}/members`,
        superAdmin,
        { userId },
      )
    ).status,
  ).toBe(201);

  const cookie = sessionCookie(
    await signIn(employee.email, employee.password),
  )!;
  const leave = () =>
    post("/api/auth/organization/leave", cookie, { organizationId });
  expect((await leave()).status).toBe(200);
  // Not a member any more: refused, and nothing is recorded a second time.
  expect((await leave()).status).toBe(400);

  const events = await client`
    select actor_id, target_user_id, detail from directory.auth_audit_event
    where type = 'user.subsidiary.removed' and target_user_id = ${userId}`;
  expect([...events]).toEqual([
    { actor_id: userId, detail: organizationId, target_user_id: userId },
  ]);
});

test("direct organization writes need an identity administrator with MFA", async () => {
  const cookie = await adminCookie("super-admin");
  const created = await request("/api/auth-management/subsidiaries", {
    method: "POST",
    headers: { cookie },
    body: JSON.stringify({
      name: "Direct writes",
      slug: `direct-${crypto.randomUUID()}`,
    }),
  });
  expect(created.status).toBe(201);
  const organizationId = (await created.json()).data.id;
  for (const [role, mfa, code] of [
    ["user", true, "IDENTITY_ADMIN_REQUIRED"],
    ["helpdesk", true, "IDENTITY_ADMIN_REQUIRED"],
    ["admin", false, "PRIVILEGED_TWO_FACTOR_REQUIRED"],
  ] as const) {
    const refused = await request("/api/auth/organization/update", {
      method: "POST",
      headers: { cookie: await adminCookie(role, mfa) },
      body: JSON.stringify({ data: { name: "Taken over" }, organizationId }),
    });
    expect(refused.status).toBe(403);
    expect((await refused.json()).code).toBe(code);
  }
  const [stored] = await app.get<Database>(DATABASE)
    .$client`select name from auth.organization where id = ${organizationId}`;
  expect(stored.name).toBe("Direct writes");
});

test("nobody is given a role above member straight through Better Auth's add-member", async () => {
  const cookie = await adminCookie("super-admin");
  const send = (path: string, body: unknown) =>
    request(path, {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify(body),
    });
  const created = await send("/api/auth-management/subsidiaries", {
    name: "Direct members",
    slug: `members-${crypto.randomUUID()}`,
  });
  expect(created.status).toBe(201);
  const organizationId = (await created.json()).data.id;
  const userId = await userIdOf(
    (await issueAccount("QaDirectMember123!")).email,
  );
  // Better Auth serves add-member to the server alone. Were an upgrade to serve
  // it over HTTP, a role above member must still be refused.
  for (const role of ["owner", "admin", ["member", "owner"], undefined])
    expect(
      (
        await send("/api/auth/organization/add-member", {
          organizationId,
          role,
          userId,
        })
      ).status,
      String(role),
    ).toBeOneOf([403, 404]);
  const rows = await app.get<Database>(DATABASE)
    .$client`select id from auth.member where organization_id = ${organizationId} and user_id = ${userId}`;
  expect(rows).toHaveLength(0);
});

test("a lapsed timed suspension allows an access review, and suspending again revokes new grants", async () => {
  const cookie = await adminCookie("super-admin");
  const reviewer = await adminCookie("access-reviewer");
  const targetId = await sessionUserId(await adminCookie("admin"));
  const sql = app.get<Database>(DATABASE).$client;
  const review = () =>
    request(`/api/directory/access-reviews/${targetId}`, {
      method: "POST",
      headers: { cookie: reviewer },
      body: "{}",
    });
  const send = (path: string, body: unknown) =>
    request(path, {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify(body),
    });
  const suspend = (extra = {}) =>
    send("/api/auth/admin/ban-user", {
      banReason: "Case 12345678",
      userId: targetId,
      ...extra,
    });
  expect((await suspend({ banExpiresIn: 3600 })).status).toBe(200);
  expect((await review()).status).toBe(400);
  // Nobody signs in, so Better Auth never clears `banned` itself.
  await sql`update auth."user" set ban_expires = now() - interval '1 minute' where id = ${targetId}`;
  expect((await review()).status).toBe(201);

  const subsidiary = await send("/api/auth-management/subsidiaries", {
    name: "Suspended again",
    slug: `again-${crypto.randomUUID()}`,
  });
  const organizationId = (await subsidiary.json()).data.id;
  const joined = await send(
    `/api/auth-management/subsidiaries/${organizationId}/members`,
    { userId: targetId },
  );
  expect(joined.status).toBe(201);
  const grant = await send("/api/access-control/assignments", {
    organizationId,
    roleId: "system-domain-administrator",
    scope: "subsidiary",
    userId: targetId,
  });
  expect(grant.status).toBe(201);
  const assignmentId = (await grant.json()).data.id;
  expect((await suspend()).status).toBe(200);
  const [assignment] =
    await sql`select revoked_at from access_control.access_assignment where id = ${assignmentId}`;
  expect(assignment.revoked_at).not.toBeNull();
});

// Postgres refuses a NUL in text, so each of these answered 500 before.
test("a NUL is a 400 on core's own routes and on Better Auth's", async () => {
  const cookie = await adminCookie("super-admin");
  const employee = await issueAccount("QaNulPassword123!");
  const userId = await userIdOf(employee.email);
  const send = (method: string, path: string, body?: unknown) =>
    request(path, {
      method,
      headers: { cookie },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  for (const [method, path, body] of [
    [
      "POST",
      "/api/auth-management/subsidiaries",
      { name: "A\0b", slug: "nul" },
    ],
    [
      "POST",
      `/api/auth-management/users/${userId}/offboard`,
      { reason: "Case QA-100 \0 reviewed" },
    ],
    ["GET", "/api/directory/users/%00/personal-email"],
    ["GET", "/api/access-control/me?organizationId=a%00b"],
    ["POST", "/api/auth/update-user", { name: "A\0b" }],
    [
      "POST",
      "/api/auth/reset-password",
      { newPassword: "QaNulPassword123!", token: "\0" },
    ],
    ["GET", "/api/auth/oauth2/authorize?client_id=%00&response_type=code"],
  ] as const) {
    const response = await send(method, path, body);
    expect([path, response.status]).toEqual([path, 400]);
    // Any other 400 would not show that the NUL was what got refused.
    expect((await response.json()).message).toBe(
      "Text cannot contain a null character.",
    );
  }
  const [kept] = await app.get<Database>(DATABASE).$client`
    select banned from auth."user" where id = ${userId}`;
  expect(kept.banned).not.toBe(true);
});
