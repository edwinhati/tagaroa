import { expect, test } from "bun:test";

import {
  DATABASE,
  type Database,
} from "../../src/platform/database/database.module";
import {
  adminCookie,
  app,
  issueAccount,
  request,
  serveCore,
  sessionUserId,
  signIn,
  userIdOf,
} from "./harness";

serveCore();

test("subsidiary and team rename, membership removal and team deletion persist while subsidiary deletion is refused", async () => {
  const cookie = await adminCookie("super-admin");
  const send = (path: string, body: unknown) =>
    request(path, {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify(body),
    });
  const subsidiary = await send("/api/auth-management/subsidiaries", {
    name: "QA CRUD",
    slug: `crud-${crypto.randomUUID()}`,
  });
  expect(subsidiary.status).toBe(201);
  const organizationId = (await subsidiary.json()).data.id;
  expect(
    (await send("/api/auth/organization/set-active", { organizationId }))
      .status,
  ).toBe(200);
  expect(
    (
      await send("/api/auth/organization/update", {
        organizationId,
        data: { name: "QA renamed" },
      })
    ).status,
  ).toBe(200);
  const team = await send(
    `/api/auth-management/subsidiaries/${organizationId}/teams`,
    { name: "QA team" },
  );
  expect(team.status).toBe(201);
  const teamId = (await team.json()).data.id;
  expect(
    (
      await send("/api/auth/organization/update-team", {
        teamId,
        data: { name: "QA renamed team" },
      })
    ).status,
  ).toBe(200);
  const employee = await issueAccount("QaMemberPassword123!");
  const login = await signIn(employee.email, employee.password);
  expect(login.status).toBe(200);
  const userId = (await login.json()).user.id;
  for (const deniedCookie of [
    await adminCookie("user"),
    await adminCookie("admin", false),
  ]) {
    expect(
      (
        await request(
          `/api/auth-management/subsidiaries/${organizationId}/members`,
          {
            method: "POST",
            headers: { cookie: deniedCookie },
            body: JSON.stringify({ userId, role: "member" }),
          },
        )
      ).status,
    ).toBe(403);
  }
  expect(
    (
      await send(
        `/api/auth-management/subsidiaries/${organizationId}/members`,
        { userId, role: "owner" },
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await send(
        `/api/auth-management/subsidiaries/${organizationId}/members`,
        { userId, role: "member" },
      )
    ).status,
  ).toBe(201);
  const membersPath = `/api/auth-management/subsidiaries/${organizationId}/members`;
  expect((await send(membersPath, { userId })).status).toBe(409);
  const racer = await issueAccount("QaRacerPassword123!");
  const racerId = (await (await signIn(racer.email, racer.password)).json())
    .user.id;
  const raced = await Promise.all([
    send(membersPath, { userId: racerId }),
    send(membersPath, { userId: racerId }),
  ]);
  expect(raced.map((r) => r.status).sort()).toEqual([201, 409]);
  expect(
    (
      await app.get<Database>(DATABASE)
        .$client`select id from auth.member where organization_id = ${organizationId} and user_id = ${racerId}`
    ).length,
  ).toBe(1);
  expect(
    (await send("/api/auth/organization/add-team-member", { teamId, userId }))
      .status,
  ).toBe(200);
  expect(
    (
      await send("/api/auth/organization/remove-member", {
        organizationId,
        memberIdOrEmail: employee.email,
      })
    ).status,
  ).toBe(200);
  const sql = app.get<Database>(DATABASE).$client;
  expect(
    (
      await sql`select id from auth.team_member where team_id = ${teamId} and user_id = ${userId}`
    ).length,
  ).toBe(0);
  expect(
    (await sql`select name from auth.team where id = ${teamId}`)[0].name,
  ).toBe("QA renamed team");
  expect(
    (
      await sql`select name from auth.organization where id = ${organizationId}`
    )[0].name,
  ).toBe("QA renamed");
  expect(
    (await send("/api/auth/organization/remove-team", { teamId })).status,
  ).toBe(400);
  expect(
    (
      await send(`/api/auth-management/subsidiaries/${organizationId}/teams`, {
        name: "QA retained team",
      })
    ).status,
  ).toBe(201);
  expect(
    (await send("/api/auth/organization/remove-team", { teamId })).status,
  ).toBe(200);
  const deletion = await send("/api/auth/organization/delete", {
    organizationId,
  });
  expect(deletion.status).toBe(403);
  expect((await deletion.json()).code).toBe("ORGANIZATION_WRITE_NOT_AVAILABLE");
  for (const [path, body] of [
    [
      "/api/auth/organization/update-member-role",
      { memberId: userId, role: "owner", organizationId },
    ],
    [
      "/api/auth/organization/invite-member",
      { email: employee.email, role: "member", organizationId },
    ],
    [
      "/api/auth/organization/create-team",
      { name: "Unaudited team", organizationId },
    ],
  ] as const) {
    const refused = await send(path, body);
    expect(refused.status).toBe(403);
    expect((await refused.json()).code).toBe(
      "ORGANIZATION_WRITE_NOT_AVAILABLE",
    );
  }
  const trail = await sql`
    select type from directory.auth_audit_event
    where detail in (${organizationId}, ${teamId})
  `;
  expect(trail.map((row: { type: string }) => row.type)).toEqual(
    expect.arrayContaining([
      "subsidiary.updated",
      "team.updated",
      "team.removed",
    ]),
  );
  // The first removal was refused while the subsidiary had one team left.
  expect(
    trail.filter((row: { type: string }) => row.type === "team.removed"),
  ).toHaveLength(1);
  expect(
    (await sql`select id from auth.organization where id = ${organizationId}`)
      .length,
  ).toBe(1);
});

test("custom roles persist, reject duplicates and stale grants, and archive", async () => {
  const cookie = await adminCookie("super-admin");
  const input = {
    key: `qa-${crypto.randomUUID()}`,
    name: `QA ${crypto.randomUUID()}`,
    description: "Integration scope",
    permissions: ["domain:administer"],
  };
  const send = (path: string, method: string, body?: unknown) =>
    request(path, {
      method,
      headers: { cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const created = await send("/api/access-control/roles", "POST", input);
  expect(created.status).toBe(201);
  const { data: role } = await created.json();
  expect(role.key).toBe(input.key);
  expect((await send("/api/access-control/roles", "POST", input)).status).toBe(
    409,
  );
  const changed = await send(`/api/access-control/roles/${role.id}`, "PATCH", {
    ...input,
    name: `${input.name} revised`,
  });
  expect(changed.status).toBe(200);
  expect((await changed.json()).data.name).toBe(`${input.name} revised`);
  const session = await (
    await request("/api/auth/get-session", { headers: { cookie } })
  ).json();
  await app.get<Database>(DATABASE).$client`
    update auth.session set created_at = now() - interval '16 minutes' where id = ${session.session.id}
  `;
  expect(
    (await send(`/api/access-control/roles/${role.id}`, "DELETE")).status,
  ).toBe(403);
  await app.get<Database>(DATABASE).$client`
    update auth.session set created_at = now() - interval '1 minute' where id = ${session.session.id}
  `;
  expect(
    (await send(`/api/access-control/roles/${role.id}`, "DELETE")).status,
  ).toBe(200);
  expect(
    (await send(`/api/access-control/roles/${role.id}`, "PATCH", input)).status,
  ).toBe(404);
});

test("subsidiaries, teams, positions, scoped assignments and emergency access persist", async () => {
  const cookie = await adminCookie("super-admin");
  const send = (path: string, method: string, body?: unknown) =>
    request(path, {
      method,
      headers: { cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const session = await (await send("/api/auth/get-session", "GET")).json();
  const userId = session.user.id;
  const invalid = await send("/api/auth-management/subsidiaries", "POST", {
    name: " ",
    slug: "Invalid slug",
  });
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toEqual({
    details: [
      { field: "name", message: "Name is required." },
      {
        field: "slug",
        message:
          "Slug must contain lowercase letters, numbers, and single hyphens only.",
      },
    ],
    error: "Bad Request",
    message: "Name is required.",
    statusCode: 400,
  });
  const subsidiary = await send("/api/auth-management/subsidiaries", "POST", {
    name: "QA scope",
    slug: `qa-${crypto.randomUUID()}`,
  });
  expect(subsidiary.status).toBe(201);
  const organizationId = (await subsidiary.json()).data.id;
  const team = await send(
    `/api/auth-management/subsidiaries/${organizationId}/teams`,
    "POST",
    { name: "Engineering" },
  );
  expect(team.status).toBe(201);
  const teamId = (await team.json()).data.id;
  const positionPath = `/api/directory/positions/group/${userId}`;
  expect(
    (await send(positionPath, "PUT", { title: "QA manager" })).status,
  ).toBe(200);
  expect(
    (
      await send(positionPath, "PUT", {
        title: "QA manager",
        managerUserId: userId,
      })
    ).status,
  ).toBe(400);
  expect((await send(positionPath, "PUT", { title: " " })).status).toBe(400);
  const colleague = await issueAccount("QaCyclePassword123!");
  const colleagueLogin = await signIn(colleague.email, colleague.password);
  expect(colleagueLogin.status).toBe(200);
  const colleagueId = (await colleagueLogin.json()).user.id;
  expect(
    (
      await send(positionPath, "PUT", {
        title: "QA manager",
        managerUserId: colleagueId,
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await send(`/api/directory/positions/group/${colleagueId}`, "PUT", {
        title: "QA colleague",
        managerUserId: userId,
      })
    ).status,
  ).toBe(400);
  // The group scope is keyed "group"; a subsidiary of that id is not it.
  expect(
    (
      await send(
        `/api/directory/positions/subsidiaries/group/${userId}`,
        "DELETE",
      )
    ).status,
  ).toBe(404);
  expect((await send(positionPath, "DELETE")).status).toBe(200);
  const own = `/api/access-control/me?organizationId=${organizationId}&teamId=${teamId}`;
  expect((await (await send(own, "GET")).json()).data.permissions).toEqual([]);
  const input = {
    organizationId,
    teamId: null,
    scope: "subsidiary",
    roleId: "system-domain-administrator",
    userId,
  };
  // A date JavaScript reads and PostgreSQL has no text form for.
  const farExpiry = await send("/api/access-control/assignments", "POST", {
    ...input,
    expiresAt: "+010000-01-01T00:00:00.000Z",
  });
  expect(farExpiry.status).toBe(400);
  const assignment = await send(
    "/api/access-control/assignments",
    "POST",
    input,
  );
  expect(assignment.status).toBe(201);
  const assignmentId = (await assignment.json()).data.id;
  const foreignSubsidiary = await send(
    "/api/auth-management/subsidiaries",
    "POST",
    {
      name: "Foreign scope",
      slug: `qa-foreign-${crypto.randomUUID()}`,
    },
  );
  expect(foreignSubsidiary.status).toBe(201);
  const foreignId = (await foreignSubsidiary.json()).data.id;
  const foreignTeam = await send(
    `/api/auth-management/subsidiaries/${foreignId}/teams`,
    "POST",
    { name: "Foreign team" },
  );
  expect(foreignTeam.status).toBe(201);
  const foreignTeamId = (await foreignTeam.json()).data.id;
  const mismatched = await send(
    `/api/access-control/me?organizationId=${organizationId}&teamId=${foreignTeamId}`,
    "GET",
  );
  expect(mismatched.status).toBe(200);
  expect((await mismatched.json()).data.permissions).toEqual([]);

  expect((await (await send(own, "GET")).json()).data.permissions).toContain(
    "domain:administer",
  );
  expect(
    (await send(`/api/access-control/assignments/${assignmentId}`, "DELETE"))
      .status,
  ).toBe(200);
  expect((await (await send(own, "GET")).json()).data.permissions).toEqual([]);
  const sibling = await send(
    `/api/auth-management/subsidiaries/${organizationId}/teams`,
    "POST",
    { name: "QA sibling" },
  );
  expect(sibling.status).toBe(201);
  const siblingId = (await sibling.json()).data.id;
  expect(
    (
      await send("/api/auth/organization/set-active", "POST", {
        organizationId,
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await send("/api/auth/organization/add-team-member", "POST", {
        teamId,
        userId,
      })
    ).status,
  ).toBe(200);
  const narrow = await send("/api/access-control/assignments", "POST", {
    ...input,
    scope: "team",
    teamId,
  });
  expect(narrow.status).toBe(201);
  const narrowId = (await narrow.json()).data.id;
  expect((await (await send(own, "GET")).json()).data.permissions).toContain(
    "domain:administer",
  );
  expect(
    (
      await (
        await send(
          `/api/access-control/me?organizationId=${organizationId}&teamId=${siblingId}`,
          "GET",
        )
      ).json()
    ).data.permissions,
  ).toEqual([]);
  expect(
    (
      await send("/api/auth/organization/remove-team-member", "POST", {
        teamId,
        userId,
      })
    ).status,
  ).toBe(200);
  expect((await (await send(own, "GET")).json()).data.permissions).toEqual([]);
  expect(
    (
      await send("/api/auth/organization/add-team-member", "POST", {
        teamId,
        userId,
      })
    ).status,
  ).toBe(200);
  // Restoring membership does not revive the grant revoked on departure.
  expect((await (await send(own, "GET")).json()).data.permissions).toEqual([]);
  expect(
    (await send(`/api/access-control/assignments/${narrowId}`, "DELETE"))
      .status,
  ).toBe(404);
  const elevationInput = {
    organizationId,
    teamId,
    scope: "team",
    permission: "domain:administer",
    reason: "QA emergency recovery",
  };
  expect(
    (
      await send("/api/access-control/break-glass", "POST", {
        ...elevationInput,
        reason: " ",
      })
    ).status,
  ).toBe(400);
  const elevation = await send(
    "/api/access-control/break-glass",
    "POST",
    elevationInput,
  );
  expect(elevation.status).toBe(201);
  const elevationId = (await elevation.json()).data.id;
  expect(
    (
      await (await send("/api/access-control/break-glass", "GET")).json()
    ).data.map((item: { id: string }) => item.id),
  ).toContain(elevationId);
  const otherSessionCookie = await adminCookie("super-admin", true, userId);
  const otherSession = await request("/api/access-control/break-glass", {
    headers: { cookie: otherSessionCookie },
  });
  expect(otherSession.status).toBe(200);
  expect((await otherSession.json()).data).toEqual([]);
  expect(
    (
      await request(`/api/access-control/break-glass/${elevationId}`, {
        method: "DELETE",
        headers: { cookie: otherSessionCookie },
      })
    ).status,
  ).toBe(404);
  expect((await (await send(own, "GET")).json()).data.permissions).toContain(
    "domain:administer",
  );
  // Emergency access to one team reaches neither its subsidiary nor a sibling.
  for (const scope of ["", `&teamId=${siblingId}`])
    expect(
      (
        await (
          await send(
            `/api/access-control/me?organizationId=${organizationId}${scope}`,
            "GET",
          )
        ).json()
      ).data.permissions,
    ).toEqual([]);
  const sql = app.get<Database>(DATABASE).$client;
  const auditEvents = await sql`
    select type from directory.auth_audit_event where actor_id = ${userId}
  `;
  expect(auditEvents.map((event: { type: string }) => event.type)).toContain(
    "access.break-glass.activated",
  );
  // Asking what emergency access allows is not using it (ISSUE-267). A
  // guarded route records the use; the service unit tests pin that.
  expect(
    auditEvents.map((event: { type: string }) => event.type),
  ).not.toContain("access.break-glass.used");
  await sql`update access_control.break_glass_elevation set expires_at = now() - interval '1 second' where id = ${elevationId}`;
  expect(
    (await (await send("/api/access-control/break-glass", "GET")).json()).data,
  ).toEqual([]);
  expect((await (await send(own, "GET")).json()).data.permissions).toEqual([]);
  // Expired is already over: ending it again would rewrite when it ended.
  expect(
    (await send(`/api/access-control/break-glass/${elevationId}`, "DELETE"))
      .status,
  ).toBe(404);
  const [expired] = await sql`
    select ended_at from access_control.break_glass_elevation where id = ${elevationId}
  `;
  expect(expired.ended_at).toBeNull();
  await sql`update access_control.break_glass_elevation set expires_at = now() + interval '1 minute' where id = ${elevationId}`;
  expect(
    (await send(`/api/access-control/break-glass/${elevationId}`, "DELETE"))
      .status,
  ).toBe(200);
  expect((await (await send(own, "GET")).json()).data.permissions).toEqual([]);
});

test("privileged access reviews require an independent reviewer and an active privileged target", async () => {
  const cookie = await adminCookie("access-reviewer");
  const self = await (
    await request("/api/auth/get-session", { headers: { cookie } })
  ).json();
  const review = (id: string) =>
    request(`/api/directory/access-reviews/${id}`, {
      method: "POST",
      headers: { cookie },
      body: "{}",
    });
  expect((await review(self.user.id)).status).toBe(403);
  expect((await review(`missing-${crypto.randomUUID()}`)).status).toBe(404);
  const targetCookie = await adminCookie("admin");
  const target = await (
    await request("/api/auth/get-session", {
      headers: { cookie: targetCookie },
    })
  ).json();
  expect((await review(target.user.id)).status).toBe(201);
  const [stored] = await app.get<Database>(DATABASE)
    .$client`select reviewed_by from directory.privileged_access_review where user_id = ${target.user.id}`;
  expect(stored.reviewed_by).toBe(self.user.id);
});

test("business reviews persist, reject stale and self decisions, and retain emergency history after session deletion", async () => {
  const cookie = await adminCookie("super-admin");
  const send = (path: string, body?: unknown, useCookie = cookie) =>
    request(path, {
      method: body === undefined ? "GET" : "POST",
      headers: { cookie: useCookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const operator = await (await send("/api/auth/get-session")).json();
  const subsidiary = await send("/api/auth-management/subsidiaries", {
    name: "Review scope",
    slug: `review-${crypto.randomUUID()}`,
  });
  expect(subsidiary.status).toBe(201);
  const organizationId = (await subsidiary.json()).data.id;
  const assignment = await send("/api/access-control/assignments", {
    organizationId,
    scope: "subsidiary",
    roleId: "system-domain-administrator",
    userId: operator.user.id,
  });
  expect(assignment.status).toBe(201);
  const assignmentId = (await assignment.json()).data.id;
  const subjects = (await (await send("/api/access-control/reviews")).json())
    .data;
  const subject = subjects.find(
    (row: { id: string }) => row.id === assignmentId,
  );
  expect(subject.eligible).toBe(true);
  const input = {
    decision: "confirmed",
    note: "Manager confirmed responsibility in case 123",
    snapshot: subject.snapshot,
  };
  const path = `/api/access-control/reviews/assignment/${assignmentId}`;
  expect((await send(path, input)).status).toBe(403);
  const reviewer = await adminCookie("access-reviewer");
  expect(
    (await send(path, { ...input, snapshot: "outdated" }, reviewer)).status,
  ).toBe(409);
  expect((await send(path, input, reviewer)).status).toBe(201);
  const reviewed = (
    await (
      await send("/api/access-control/reviews", undefined, reviewer)
    ).json()
  ).data.find((row: { id: string }) => row.id === assignmentId);
  expect(reviewed.review.decision).toBe("confirmed");
  const sql = app.get<Database>(DATABASE).$client;
  await sql`update access_control.access_assignment set expires_at = now() + interval '1 day' where id = ${assignmentId}`;
  const changed = (
    await (
      await send("/api/access-control/reviews", undefined, reviewer)
    ).json()
  ).data.find((row: { id: string }) => row.id === assignmentId);
  expect(changed.review).toBeNull();
  const activation = await send("/api/access-control/break-glass", {
    organizationId,
    scope: "subsidiary",
    permission: "domain:administer",
    reason: "Restore a reviewed configuration",
  });
  expect(activation.status).toBe(201);
  const elevationId = (await activation.json()).data.id;
  await sql`update access_control.break_glass_elevation set expires_at = now() - interval '1 second' where id = ${elevationId}`;
  await sql`delete from auth.session where id = ${operator.session.id}`;
  const retained = (
    await (
      await send("/api/access-control/reviews", undefined, reviewer)
    ).json()
  ).data.find((row: { id: string }) => row.id === elevationId);
  expect(retained.eligible).toBe(true);
  expect(
    (
      await send(
        `/api/access-control/reviews/emergency/${elevationId}`,
        { ...input, decision: "flagged", snapshot: retained.snapshot },
        reviewer,
      )
    ).status,
  ).toBe(201);
  const [stored] =
    await sql`select decision from access_control.access_review where subject_id = ${elevationId}`;
  expect(stored.decision).toBe("flagged");
});

test("domain links use immutable team ids, survive renames, and require current membership", async () => {
  const cookie = await adminCookie("super-admin");
  const send = (
    path: string,
    method = "GET",
    body?: unknown,
    authCookie = cookie,
  ) =>
    request(path, {
      method,
      headers: { cookie: authCookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const operator = await (await send("/api/auth/get-session")).json();
  const created = await send("/api/auth-management/subsidiaries", "POST", {
    name: "Bound domain",
    slug: `binding-${crypto.randomUUID()}`,
  });
  const organizationId = (await created.json()).data.id;
  const team = await send(
    `/api/auth-management/subsidiaries/${organizationId}/teams`,
    "POST",
    { name: "Engineering" },
  );
  const teamId = (await team.json()).data.id;
  expect(
    (
      await send("/api/auth/organization/set-active", "POST", {
        organizationId,
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await send("/api/auth/organization/add-team-member", "POST", {
        teamId,
        userId: operator.user.id,
      })
    ).status,
  ).toBe(200);
  const mine = async () =>
    (await (await send("/api/access-control/domains")).json()).data.filter(
      (row: { teamId: string }) => row.teamId === teamId,
    );
  expect(await mine()).toEqual([]);
  const path = `/api/access-control/teams/${teamId}/domain`;
  const reviewer = await adminCookie("access-reviewer");
  expect(
    (await send(path, "PUT", { domainSlug: "engineering" }, reviewer)).status,
  ).toBe(403);
  expect((await send(path, "PUT", { domainSlug: "invented" })).status).toBe(
    400,
  );
  expect((await send(path, "PUT", { domainSlug: "engineering" })).status).toBe(
    200,
  );
  expect(
    (await mine()).map((row: { domainSlug: string }) => row.domainSlug),
  ).toEqual(["engineering"]);
  expect(
    (
      await send("/api/auth/organization/update-team", "POST", {
        teamId,
        data: { name: "Platform delivery" },
      })
    ).status,
  ).toBe(200);
  expect(
    (await mine()).map((row: { domainSlug: string }) => row.domainSlug),
  ).toEqual(["engineering"]);
  const foreign = await send(
    "/api/access-control/domains",
    "GET",
    undefined,
    reviewer,
  );
  expect((await foreign.json()).data).toEqual([]);
  expect(
    (
      await send("/api/auth/organization/remove-team-member", "POST", {
        teamId,
        userId: operator.user.id,
      })
    ).status,
  ).toBe(200);
  expect(await mine()).toEqual([]);
});

test("an admin who did not create a subsidiary manages its team rosters through core", async () => {
  const as =
    (cookie: string) => (path: string, method: string, body?: unknown) =>
      request(path, {
        method,
        headers: { cookie },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
  const creator = as(await adminCookie("super-admin"));
  const admin = as(await adminCookie("admin"));
  const sql = app.get<Database>(DATABASE).$client;
  const subsidiary = await creator(
    "/api/auth-management/subsidiaries",
    "POST",
    {
      name: "QA roster",
      slug: `roster-${crypto.randomUUID()}`,
    },
  );
  expect(subsidiary.status).toBe(201);
  const organizationId = (await subsidiary.json()).data.id;
  const team = await creator(
    `/api/auth-management/subsidiaries/${organizationId}/teams`,
    "POST",
    { name: "QA roster team" },
  );
  expect(team.status).toBe(201);
  const teamId = (await team.json()).data.id;
  const idOf = async (email: string) =>
    (await sql`select id from auth."user" where email = ${email}`)[0]
      .id as string;
  const userId = await idOf((await issueAccount("QaRosterPassword123!")).email);
  const stranger = await idOf(
    (await issueAccount("QaStrangerPassword123!")).email,
  );
  expect(
    (
      await admin(
        `/api/auth-management/subsidiaries/${organizationId}/members`,
        "POST",
        { userId },
      )
    ).status,
  ).toBe(201);
  const roster = `/api/auth-management/subsidiaries/${organizationId}/teams/${teamId}/members`;
  const rows = async () =>
    (
      await sql`select id from auth.team_member where team_id = ${teamId} and user_id = ${userId}`
    ).length;

  // Not a member of the subsidiary, yet the roster is theirs to change.
  expect((await admin(roster, "POST", { userId })).status).toBe(201);
  expect((await admin(roster, "POST", { userId })).status).toBe(201);
  expect(await rows()).toBe(1);
  expect((await admin(roster, "POST", { userId: stranger })).status).toBe(400);
  expect(
    (
      await admin(
        `/api/auth-management/subsidiaries/elsewhere/teams/${teamId}/members`,
        "POST",
        { userId },
      )
    ).status,
  ).toBe(404);
  expect((await admin(`${roster}/${userId}`, "DELETE")).status).toBe(200);
  expect(await rows()).toBe(0);
  expect((await admin(`${roster}/${userId}`, "DELETE")).status).toBe(404);
  // Removing someone outside the subsidiary is "not on this team", not "add them".
  expect((await admin(`${roster}/${stranger}`, "DELETE")).status).toBe(404);
  const trail = await sql`
    select type from directory.auth_audit_event
    where target_user_id = ${userId} and detail = ${teamId}
  `;
  expect(trail.map((row: { type: string }) => row.type).sort()).toEqual([
    "user.team.added",
    "user.team.added",
    "user.team.removed",
  ]);
});

test("only support operators read a personal address, one person at a time", async () => {
  const employee = await issueAccount("PersonalAddress123!");
  const userId = await userIdOf(employee.email);
  const personalEmail = `personal.${employee.email}`;
  const read = (cookie?: string) =>
    request(`/api/directory/users/${userId}/personal-email`, {
      headers: cookie ? { cookie } : {},
    });

  for (const role of ["helpdesk", "admin", "super-admin"]) {
    const answer = await read(await adminCookie(role));
    expect(answer.status, role).toBe(200);
    expect(await answer.json()).toEqual({ data: { personalEmail } });
  }
  for (const role of ["user", "access-reviewer"])
    expect((await read(await adminCookie(role))).status, role).toBe(403);
  expect((await read(await adminCookie("admin", false))).status).toBe(403);
  expect((await read()).status).toBe(401);

  // It never rides along in a listing, whoever asks.
  const cookie = await adminCookie("super-admin");
  for (const path of [
    `/api/auth/admin/get-user?id=${userId}`,
    `/api/auth/admin/list-users?searchField=email&searchValue=${encodeURIComponent(employee.email)}`,
    `/api/directory/users/${userId}/accounts`,
    "/api/directory/dashboard?peopleLimit=100&attentionLimit=100",
  ]) {
    const listing = await request(path, { headers: { cookie } });
    expect(listing.status, path).toBe(200);
    expect(await listing.text(), path).not.toContain(personalEmail);
  }
});

test("a person's linked accounts are listed to operators without their secrets", async () => {
  const employee = await issueAccount("LinkedAccounts123!");
  const userId = await userIdOf(employee.email);
  const path = `/api/directory/users/${userId}/accounts`;
  const list = async (role: string) =>
    request(path, { headers: { cookie: await adminCookie(role) } });

  expect((await list("user")).status).toBe(403);
  const listed = await list("access-reviewer");
  expect(listed.status).toBe(200);
  const { data, meta } = await listed.json();
  expect(meta.total).toBe(1);
  expect(Object.keys(data[0]).sort()).toEqual([
    "accountId",
    "createdAt",
    "id",
    "providerId",
  ]);
  expect(data[0].providerId).toBe("credential");
});

test("an assignment's expiry, the read endpoints and a team's domain answer from what is stored", async () => {
  const cookie = await adminCookie("super-admin");
  const send = (path: string, method = "GET", body?: unknown, as = cookie) =>
    request(path, {
      method,
      headers: { cookie: as },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const read = async (path: string, as = cookie) => {
    const response = await send(path, "GET", undefined, as);
    expect(response.status).toBe(200);
    return (await response.json()).data;
  };
  const operatorId = await sessionUserId(cookie);
  const subsidiary = await send("/api/auth-management/subsidiaries", "POST", {
    name: "Reads",
    slug: `reads-${crypto.randomUUID()}`,
  });
  const organizationId = (await subsidiary.json()).data.id;
  const team = await send(
    `/api/auth-management/subsidiaries/${organizationId}/teams`,
    "POST",
    { name: "Platform" },
  );
  const teamId = (await team.json()).data.id;

  const missing = `/api/auth-management/subsidiaries/missing-${crypto.randomUUID()}`;
  expect(
    (await send(`${missing}/teams`, "POST", { name: "Lost" })).status,
  ).toBe(404);
  expect(
    (await send(`${missing}/members`, "POST", { userId: operatorId })).status,
  ).toBe(404);

  const memberCookie = await adminCookie("user");
  const userId = await sessionUserId(memberCookie);
  // A team of another subsidiary is refused, and leaves no membership behind.
  const other = await send("/api/auth-management/subsidiaries", "POST", {
    name: "Other",
    slug: `other-${crypto.randomUUID()}`,
  });
  const otherId = (await other.json()).data.id;
  const foreign = await send(
    `/api/auth-management/subsidiaries/${otherId}/members`,
    "POST",
    { teamId, userId },
  );
  expect(foreign.status).toBeGreaterThanOrEqual(400);
  expect(foreign.status).toBeLessThan(500);
  const sql = app.get<Database>(DATABASE).$client;
  expect(
    await sql`select id from auth.team_member where user_id = ${userId}`,
  ).toHaveLength(0);

  expect(
    (
      await send(
        `/api/auth-management/subsidiaries/${organizationId}/members`,
        "POST",
        { teamId, userId },
      )
    ).status,
  ).toBe(201);
  expect(
    (
      await send(`/api/access-control/teams/${teamId}/domain`, "PUT", {
        domainSlug: "engineering",
      })
    ).status,
  ).toBe(200);
  const bound = { domainSlug: "engineering", teamId };
  expect(await read("/api/access-control/team-domains")).toContainEqual(
    expect.objectContaining(bound),
  );
  expect(
    await read("/api/access-control/domains", memberCookie),
  ).toContainEqual(expect.objectContaining(bound));

  const granted = await send("/api/access-control/assignments", "POST", {
    organizationId,
    roleId: "system-domain-administrator",
    scope: "subsidiary",
    userId,
  });
  expect(granted.status).toBe(201);
  const id = (await granted.json()).data.id;
  const path = `/api/access-control/assignments/${id}`;
  expect((await send(path, "PATCH", { expiresAt: "soon" })).status).toBe(400);
  expect(
    (await send(path, "PATCH", { expiresAt: new Date(0).toISOString() }))
      .status,
  ).toBe(400);
  const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
  expect((await send(path, "PATCH", { expiresAt })).status).toBe(200);
  const listed = (await read("/api/access-control/assignments")).find(
    (row: { id: string }) => row.id === id,
  );
  expect(listed.expiresAt).toBe(expiresAt);
  // Once revoked it can no longer be extended.
  expect((await send(path, "DELETE")).status).toBe(200);
  expect((await send(path, "PATCH", { expiresAt })).status).toBe(404);

  const position = await send(
    `/api/directory/positions/group/${userId}`,
    "PUT",
    { managerUserId: operatorId, title: "Reads engineer" },
  );
  expect(position.status).toBe(200);
  const mine = await read("/api/directory/me", memberCookie);
  expect(JSON.stringify(mine)).toContain("Reads engineer");
  expect(JSON.stringify(await read("/api/directory/me"))).not.toContain(
    "Reads engineer",
  );

  for (const guarded of [
    "/api/access-control/policy",
    "/api/auth-management/access-policy",
    "/api/auth-management/recoveries",
  ]) {
    expect(await read(guarded)).toBeDefined();
    expect((await send(guarded, "GET", undefined, memberCookie)).status).toBe(
      403,
    );
  }
});

test("a team's domain is bound, changed and taken away", async () => {
  const cookie = await adminCookie("super-admin");
  const userId = await sessionUserId(cookie);
  const id = crypto.randomUUID();
  const sql = app.get<Database>(DATABASE).$client;
  await sql`insert into auth.organization (id, name, slug, created_at) values (${id}, 'Domain', ${id}, now())`;
  await sql`insert into auth.team (id, name, organization_id, created_at) values (${id}, 'Team', ${id}, now())`;
  await sql`insert into auth.member (id, user_id, organization_id, role, created_at) values (${id}, ${userId}, ${id}, 'member', now())`;
  await sql`insert into auth.team_member (id, team_id, user_id) values (${id}, ${id}, ${userId})`;
  const bind = (domainSlug: unknown, teamId: string = id) =>
    request(`/api/access-control/teams/${teamId}/domain`, {
      method: "PUT",
      headers: { cookie },
      body: JSON.stringify({ domainSlug }),
    });
  const mine = async () =>
    (
      (
        await (
          await request("/api/access-control/domains", { headers: { cookie } })
        ).json()
      ).data as { domainSlug: string; teamId: string }[]
    )
      .filter((team) => team.teamId === id)
      .map((team) => team.domainSlug);

  expect((await bind("unknown")).status).toBe(400);
  expect((await bind("finance", `missing-${id}`)).status).toBe(404);
  expect(await mine()).toEqual([]);
  expect((await bind("engineering")).status).toBe(200);
  expect(await mine()).toEqual(["engineering"]);
  expect((await bind("finance")).status).toBe(200);
  expect(await mine()).toEqual(["finance"]);
  expect((await bind(null)).status).toBe(200);
  expect(await mine()).toEqual([]);
});
