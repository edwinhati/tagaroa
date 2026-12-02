import { expect, spyOn, test } from "bun:test";

import { authenticatorCode } from "@repo/test-support/totp";

import {
  DATABASE,
  type Database,
} from "../../src/platform/database/database.module";
import {
  adminCookie,
  app,
  bearerOf,
  challenge,
  cookieJar,
  enrolledEmployee,
  issueAccount,
  request,
  serveCore,
  sessionCookie,
  signIn,
  startEnrolment,
  userIdOf,
} from "./harness";

serveCore();

test("TOTP accepts adjacent windows at rollover and rejects two-window drift", async () => {
  const employee = await issueAccount("QaBoundaryPassword123!");
  const client = app.get<Database>(DATABASE).$client;
  await client`update auth."user" set must_change_password = false where email = ${employee.email}`;
  let cookie = sessionCookie(await signIn(employee.email, employee.password))!;
  const enabled = await request("/api/auth/two-factor/enable", {
    method: "POST",
    headers: { cookie },
    body: JSON.stringify({ password: employee.password, method: "totp" }),
  });
  expect(enabled.status).toBe(200);
  const { totpURI } = await enabled.json();
  const boundary = Math.floor(Date.now() / 30_000) * 30_000;
  const now = spyOn(Date, "now");
  try {
    for (const [time, offset, status] of [
      [boundary + 29_999, -2, 401],
      [boundary + 29_999, 2, 401],
      [boundary + 29_999, -1, 200],
      [boundary + 30_000, -1, 200],
      [boundary + 30_000, 0, 200],
      [boundary + 30_000, 1, 200],
    ] as const) {
      now.mockReturnValue(time);
      const verified = await request("/api/auth/two-factor/verify-totp", {
        method: "POST",
        headers: { cookie },
        body: JSON.stringify({
          code: authenticatorCode(totpURI, time + offset * 30_000),
          trustDevice: false,
        }),
      });
      expect(verified.status).toBe(status);
      if (status === 401)
        expect((await verified.json()).code).toBe("INVALID_CODE");
      cookie = sessionCookie(verified) ?? cookie;
    }
  } finally {
    now.mockRestore();
  }
});

test("an abandoned authenticator enrolment leaves no half-enrolled factor", async () => {
  const { employee, jar, enable } = await startEnrolment(
    "QaAbandonPassword123!",
  );
  const abandoned = await enable();

  // Reloading before the first code is verified must not switch MFA on.
  const reloaded = await signIn(employee.email, employee.password);
  expect(reloaded.status).toBe(200);
  expect((await reloaded.json()).twoFactorRedirect).toBeUndefined();

  const resumed = await enable();
  expect(resumed.totpURI).not.toBe(abandoned.totpURI);
  expect(
    await app.get<Database>(DATABASE).$client`
      select verified from auth.two_factor
      where user_id = (select id from auth."user" where email = ${employee.email})
    `,
  ).toEqual([{ verified: false }]);
  const stale = await jar.post("/api/auth/two-factor/verify-totp", {
    code: authenticatorCode(abandoned.totpURI),
  });
  expect(stale.status).toBe(401);
  expect((await stale.json()).code).toBe("INVALID_CODE");
  const verified = await jar.post("/api/auth/two-factor/verify-totp", {
    code: authenticatorCode(resumed.totpURI),
  });
  expect(verified.status).toBe(200);

  const pending = await challenge(employee);
  const staleCode = await pending.post(
    "/api/auth/two-factor/verify-backup-code",
    { code: abandoned.backupCodes[0] },
  );
  expect(staleCode.status).toBe(401);
  expect((await staleCode.json()).code).toBe("INVALID_BACKUP_CODE");
  const currentCode = await pending.post(
    "/api/auth/two-factor/verify-backup-code",
    { code: resumed.backupCodes[0] },
  );
  expect(currentCode.status).toBe(200);
});

test("exhausted recovery codes are refused and the authenticator still signs in", async () => {
  const employee = await enrolledEmployee("QaExhaustPassword123!");
  expect(employee.backupCodes).toHaveLength(10);
  for (const code of employee.backupCodes) {
    const used = await (
      await challenge(employee)
    ).post("/api/auth/two-factor/verify-backup-code", { code });
    expect(used.status).toBe(200);
  }

  // Five misses spend a challenge. The account locks after ten consecutive
  // misses, so an authenticator sign-in between the halves resets that count.
  for (const codes of [
    employee.backupCodes.slice(0, 5),
    employee.backupCodes.slice(5),
  ]) {
    const pending = await challenge(employee);
    for (const code of codes) {
      const reused = await pending.post(
        "/api/auth/two-factor/verify-backup-code",
        { code },
      );
      expect(reused.status).toBe(401);
      expect((await reused.json()).code).toBe("INVALID_BACKUP_CODE");
    }
    const spent = await pending.post("/api/auth/two-factor/verify-totp", {
      code: authenticatorCode(employee.totpURI),
    });
    expect(spent.status).toBe(400);
    expect((await spent.json()).code).toBe(
      "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE",
    );
    const recovered = await (
      await challenge(employee)
    ).post("/api/auth/two-factor/verify-totp", {
      code: authenticatorCode(employee.totpURI),
    });
    expect(recovered.status).toBe(200);
  }
});

test("trusted devices and pending challenges stop working once expired", async () => {
  const employee = await enrolledEmployee("QaExpiryPassword123!");
  const client = app.get<Database>(DATABASE).$client;
  const device = await challenge(employee);
  const trusted = await device.post("/api/auth/two-factor/verify-totp", {
    code: authenticatorCode(employee.totpURI),
    trustDevice: true,
  });
  expect(trusted.status).toBe(200);
  expect(device.has("trust_device")).toBe(true);
  expect((await device.post("/api/auth/sign-out", {})).status).toBe(200);

  const skipped = await device.post("/api/auth/sign-in/email", employee);
  expect(skipped.status).toBe(200);
  expect((await skipped.json()).twoFactorRedirect).toBeUndefined();
  expect((await device.post("/api/auth/sign-out", {})).status).toBe(200);

  // Thirty days are simulated by ageing the server-side trust record.
  await client`
    update auth.verification set expires_at = now() - interval '1 second'
    where identifier like 'trust-device-%'
    and value = (select id from auth."user" where email = ${employee.email})
  `;
  const pending = await challenge(employee, device);
  await client`
    update auth.verification set expires_at = now() - interval '1 second'
    where value = (select id from auth."user" where email = ${employee.email})
    and identifier not like 'trust-device-%'
  `;
  const expired = await pending.post("/api/auth/two-factor/verify-totp", {
    code: authenticatorCode(employee.totpURI),
  });
  expect(expired.status).toBe(401);
  expect((await expired.json()).code).toBe("INVALID_TWO_FACTOR_COOKIE");

  const fresh = await (
    await challenge(employee, pending)
  ).post("/api/auth/two-factor/verify-totp", {
    code: authenticatorCode(employee.totpURI),
  });
  expect(fresh.status).toBe(200);
});

test("factor recovery requires independent verification, replaces credentials once and revokes every old factor and session", async () => {
  const issued = await issueAccount("LostFactorsPassword123!");
  const login = await signIn(issued.email, issued.password);
  const person = await login.json();
  const sql = app.get<Database>(DATABASE).$client;
  await sql`update auth."user" set must_change_password = false, two_factor_enabled = true, role = 'admin' where id = ${person.user.id}`;
  await sql`insert into auth.two_factor (id, user_id, secret, backup_codes) values (${crypto.randomUUID()}, ${person.user.id}, 'fixture-secret', 'fixture-backup')`;
  await sql`insert into auth.verification (id, identifier, value, expires_at, created_at, updated_at) values (${crypto.randomUUID()}, ${`trust-device-${crypto.randomUUID()}`}, ${person.user.id}, now() + interval '1 day', now(), now())`;
  await sql`insert into auth.passkey (id, user_id, public_key, credential_id, counter, device_type, backed_up) values (${crypto.randomUUID()}, ${person.user.id}, 'fixture-public-key', ${crypto.randomUUID()}, 0, 'singleDevice', false)`;
  const requester = await adminCookie("super-admin");
  const reviewer = await adminCookie("super-admin");
  const send = (path: string, body: unknown, cookie = requester) =>
    request(path, {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify(body),
    });
  const input = {
    reason: "Employee lost all authentication factors",
    evidence: "HR callback and manager verified; case REC-123",
    identityVerified: true,
  };
  const path = `/api/auth-management/users/${person.user.id}/factor-recovery`;
  expect((await send(path, { ...input, identityVerified: false })).status).toBe(
    400,
  );
  const requested = await send(path, input);
  expect(requested.status).toBe(201);
  const recoveryId = (await requested.json()).data.id;
  const approvePath = `/api/auth-management/recoveries/${recoveryId}/approve`;
  await sql`update auth.two_factor set failed_verification_count = 1 where user_id = ${person.user.id}`;
  expect((await send(approvePath, input)).status).toBe(403);
  expect(
    (await send(approvePath, input, await adminCookie("helpdesk"))).status,
  ).toBe(403);
  const approvals = await Promise.all([
    send(approvePath, input, reviewer),
    send(approvePath, input, reviewer),
  ]);
  expect(approvals.map((response) => response.status).sort()).toEqual([
    201, 409,
  ]);
  expect(
    approvals
      .find((response) => response.status === 201)!
      .headers.get("cache-control"),
  ).toBe("no-store");
  const completed = await approvals
    .find((response) => response.status === 201)!
    .json();
  expect(completed.data.temporaryPassword.length).toBeGreaterThanOrEqual(24);
  expect((await signIn(issued.email, issued.password)).status).toBe(401);
  const replacement = await signIn(
    issued.email,
    completed.data.temporaryPassword,
  );
  expect(replacement.status).toBe(200);
  const recovered = await replacement.json();
  expect(recovered.user.mustChangePassword).toBe(true);
  expect(recovered.user.twoFactorEnabled).toBe(false);
  expect(
    await (
      await request("/api/auth/get-session", {
        headers: { cookie: sessionCookie(login)! },
      })
    ).json(),
  ).toBeNull();
  expect(
    await sql`select id from auth.two_factor where user_id = ${person.user.id}`,
  ).toHaveLength(0);
  expect(
    await sql`select id from auth.verification where value = ${person.user.id}`,
  ).toHaveLength(0);
  expect(
    await sql`select id from auth.passkey where user_id = ${person.user.id}`,
  ).toHaveLength(0);
  const stored =
    await sql`select * from identity_operations.factor_recovery where id = ${recoveryId}`;
  expect(JSON.stringify(stored)).not.toContain(
    completed.data.temporaryPassword,
  );
  expect(stored[0].approved_by).toBeTruthy();
  const recoveredCookie = sessionCookie(replacement)!;
  expect(
    (await request("/api/directory", { headers: { cookie: recoveredCookie } }))
      .status,
  ).toBe(403);
  const changed = await request("/api/auth/change-password", {
    method: "POST",
    headers: { cookie: recoveredCookie },
    body: JSON.stringify({
      currentPassword: completed.data.temporaryPassword,
      newPassword: "RecoveredAdminPassword123!",
      revokeOtherSessions: true,
    }),
  });
  expect(changed.status).toBe(200);
  const stillBlocked = await request("/api/directory", {
    headers: { cookie: sessionCookie(changed) ?? recoveredCookie },
  });
  expect(stillBlocked.status).toBe(403);
  expect((await stillBlocked.json()).code).toBe(
    "PRIVILEGED_TWO_FACTOR_REQUIRED",
  );
});

test("stale recovery evidence cannot reset a changed account and a new verified request may replace it", async () => {
  const targetCookie = await adminCookie("admin");
  const person = await (
    await request("/api/auth/get-session", {
      headers: { cookie: targetCookie },
    })
  ).json();
  const sql = app.get<Database>(DATABASE).$client;
  // Test-helper users have no password account; add a fixture credential without enabling login.
  await sql`insert into auth.account (id, account_id, provider_id, user_id, password, created_at, updated_at) values (${crypto.randomUUID()}, ${person.user.id}, 'credential', ${person.user.id}, 'fixture-hash', now(), now())`;
  const cookie = await adminCookie("helpdesk");
  const approver = await adminCookie("super-admin");
  const input = {
    reason: "Lost registered authenticator",
    evidence: "Verified manager callback; case REC-456",
    identityVerified: true,
  };
  const path = `/api/auth-management/users/${person.user.id}/factor-recovery`;
  const send = (url: string, authCookie: string) =>
    request(url, {
      method: "POST",
      headers: { cookie: authCookie },
      body: JSON.stringify(input),
    });
  const created = await send(path, cookie);
  expect(created.status).toBe(201);
  const id = (await created.json()).data.id;
  await sql`update auth."user" set name = 'Changed while pending' where id = ${person.user.id}`;
  expect(
    (await send(`/api/auth-management/recoveries/${id}/approve`, approver))
      .status,
  ).toBe(409);
  const replacementRequest = await send(path, cookie);
  expect(replacementRequest.status).toBe(201);
  const replacementId = (await replacementRequest.json()).data.id;
  await sql`update identity_operations.factor_recovery set expires_at = now() - interval '1 second' where id = ${replacementId}`;
  expect(
    (
      await send(
        `/api/auth-management/recoveries/${replacementId}/approve`,
        approver,
      )
    ).status,
  ).toBe(409);
  expect(
    (
      await (
        await request("/api/auth/get-session", {
          headers: { cookie: targetCookie },
        })
      ).json()
    ).user.id,
  ).toBe(person.user.id);
});

test("an identity admin cannot rewrite second-factor or temporary-password state", async () => {
  const employee = await issueAccount("GuardedFields123!");
  const userId = await userIdOf(employee.email);
  const sql = app.get<Database>(DATABASE).$client;
  await sql`update auth."user" set two_factor_enabled = true where id = ${userId}`;
  const cookie = await adminCookie();
  const update = (data: Record<string, unknown>) =>
    request("/api/auth/admin/update-user", {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify({ userId, data }),
    });
  for (const data of [
    { twoFactorEnabled: false },
    { mustChangePassword: false },
    { temporaryPasswordExpiresAt: null },
    { banned: true },
    { name: "Renamed", emailVerified: false },
  ]) {
    const response = await update(data);
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("USER_FIELD_NOT_EDITABLE");
  }
  const [row] =
    await sql`select name, two_factor_enabled, must_change_password, banned
    from auth."user" where id = ${userId}`;
  expect(row).toEqual({
    banned: false,
    must_change_password: true,
    name: "Integration Employee",
    two_factor_enabled: true,
  });
  expect((await update({ name: "Renamed Employee" })).status).toBe(200);
});

test("an identity admin cannot issue an account with second-factor state set", async () => {
  const cookie = await adminCookie();
  const email = `preset-${crypto.randomUUID()}@tagaroa.test`;
  const response = await request("/api/auth/admin/create-user", {
    method: "POST",
    headers: { cookie },
    body: JSON.stringify({
      data: { personalEmail: `personal.${email}`, twoFactorEnabled: true },
      email,
      name: "Preset Factor",
      password: "PresetFactor123!",
    }),
  });
  expect(response.status).toBe(400);
  expect((await response.json()).code).toBe("USER_FIELD_NOT_EDITABLE");
  const sql = app.get<Database>(DATABASE).$client;
  expect(await sql`select id from auth."user" where email = ${email}`).toEqual(
    [],
  );
});

test("an expired temporary password is refused after the second factor too", async () => {
  const employee = await enrolledEmployee("ExpiringFactor123!");
  const sql = app.get<Database>(DATABASE).$client;
  await sql`update auth."user" set must_change_password = true,
    temporary_password_expires_at = now() + interval '1 hour' where email = ${employee.email}`;
  const jar = await challenge(employee);
  const verified = await jar.post("/api/auth/two-factor/verify-totp", {
    code: authenticatorCode(employee.totpURI, Date.now() + 30_000),
  });
  expect(verified.status).toBe(200);
  await sql`update auth."user" set temporary_password_expires_at = now() - interval '1 second'
    where email = ${employee.email}`;

  const body = JSON.stringify({
    currentPassword: employee.password,
    newPassword: "ChosenTooLate123!",
  });
  for (const headers of [
    { cookie: jar.header() },
    { authorization: bearerOf(jar.header()) },
  ] as Record<string, string>[]) {
    const changed = await request("/api/auth/change-password", {
      method: "POST",
      headers,
      body,
    });
    expect(changed.status).toBe(403);
    expect((await changed.json()).code).toBe("TEMPORARY_PASSWORD_EXPIRED");
  }

  const again = await cookieJar().post("/api/auth/sign-in/email", employee);
  expect(again.status).toBe(403);
  expect((await again.json()).code).toBe("TEMPORARY_PASSWORD_EXPIRED");
  expect(
    again.headers
      .getSetCookie()
      .some((value) => /^better-auth\.session_token=[^;]/.test(value)),
  ).toBe(false);
});

test("an edit cannot make either address the other one, even changing only one", async () => {
  const employee = await issueAccount("SeparateMailboxes123!");
  const userId = await userIdOf(employee.email);
  const cookie = await adminCookie();
  const update = (data: Record<string, unknown>) =>
    request("/api/auth/admin/update-user", {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify({ userId, data }),
    });
  for (const data of [
    { personalEmail: employee.email.toUpperCase() },
    { email: `personal.${employee.email}` },
    { email: "both@tagaroa.test", personalEmail: "both@tagaroa.test" },
  ]) {
    const response = await update(data);
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("PERSONAL_EMAIL_IS_WORKSPACE");
  }
  const sql = app.get<Database>(DATABASE).$client;
  const [row] =
    await sql`select email, personal_email from auth."user" where id = ${userId}`;
  expect(row).toEqual({
    email: employee.email,
    personal_email: `personal.${employee.email}`,
  });
  expect((await update({ name: "Renamed Employee" })).status).toBe(200);

  // Clearing the personal address leaves nothing for the new one to match.
  const swapped = await update({
    email: `personal.${employee.email}`,
    personalEmail: null,
  });
  expect(swapped.status).toBe(200);
  const [cleared] =
    await sql`select email, personal_email from auth."user" where id = ${userId}`;
  expect(cleared).toEqual({
    email: `personal.${employee.email}`,
    personal_email: null,
  });
});

test("a password that never passes its second factor ends no session and records no sign-in", async () => {
  const employee = await enrolledEmployee("unfinished-sign-in-password");
  const client = app.get<Database>(DATABASE).$client;
  const userId = await userIdOf(employee.email);
  // Three live sessions, the cap: the enrolment's own and two older devices.
  await client`
    insert into auth.session (id, token, user_id, expires_at, created_at, updated_at)
    select gen_random_uuid()::text, gen_random_uuid()::text, ${userId},
      expires_at, created_at - interval '1 hour', updated_at - interval '1 hour'
    from auth.session, generate_series(1, 2) where user_id = ${userId}
  `;
  const held = async (): Promise<string[]> =>
    (
      await client`select id from auth.session where user_id = ${userId} order by id`
    ).map((row: { id: string }) => row.id);
  const signIns = async (): Promise<number> =>
    (
      await client`
        select count(*)::int as count from directory.auth_audit_event
        where target_user_id = ${userId} and type = 'user.signed-in'`
    )[0].count;
  const sessions = await held();
  expect(sessions).toHaveLength(3);
  const recorded = await signIns();

  const jar = await challenge(employee);
  expect(await held()).toEqual(sessions);
  expect(await signIns()).toBe(recorded);

  // The second factor finishes the sign-in, and only then is one session ended.
  const verified = await jar.post("/api/auth/two-factor/verify-backup-code", {
    code: employee.backupCodes[0],
    disableSession: false,
    trustDevice: false,
  });
  expect(verified.status).toBe(200);
  expect(await signIns()).toBe(recorded + 1);
  const after = await held();
  expect(after).toHaveLength(3);
  expect(after.filter((id) => sessions.includes(id))).toHaveLength(2);
});

test("a trusted device signs in with the password alone, is recorded, and is held to the cap", async () => {
  const employee = await enrolledEmployee("trusted-device-cap-password");
  const client = app.get<Database>(DATABASE).$client;
  const userId = await userIdOf(employee.email);
  const jar = await challenge(employee);
  expect(
    (
      await jar.post("/api/auth/two-factor/verify-backup-code", {
        code: employee.backupCodes[0],
        disableSession: false,
        trustDevice: true,
      })
    ).status,
  ).toBe(200);
  const recorded = async (): Promise<number> =>
    (
      await client`
        select count(*)::int as count from directory.auth_audit_event
        where target_user_id = ${userId} and type = 'user.signed-in'`
    )[0].count;
  const before = await recorded();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const signed = await jar.post("/api/auth/sign-in/email", {
      email: employee.email,
      password: employee.password,
    });
    expect(signed.status).toBe(200);
    expect((await signed.json()).twoFactorRedirect).toBeUndefined();
  }
  expect(await recorded()).toBe(before + 3);
  const [{ count }] = await client`
    select count(*)::int as count from auth.session where user_id = ${userId}`;
  expect(count).toBe(3);
});

test("an expired temporary password ends none of the person's sessions", async () => {
  const employee = await issueAccount("expired-cap-password-12");
  const client = app.get<Database>(DATABASE).$client;
  const userId = await userIdOf(employee.email);
  for (let attempt = 0; attempt < 3; attempt += 1)
    expect((await signIn(employee.email, employee.password)).status).toBe(200);
  await client`
    update auth."user" set temporary_password_expires_at = now() - interval '1 hour'
    where id = ${userId}`;
  expect((await signIn(employee.email, employee.password)).status).toBe(403);
  const [{ count }] = await client`
    select count(*)::int as count from auth.session where user_id = ${userId}`;
  expect(count).toBe(3);
});

test("a replaced password cannot finish a sign-in it had already started", async () => {
  const employee = await enrolledEmployee("StartedSignInPassword123!");
  const userId = await userIdOf(employee.email);
  const client = app.get<Database>(DATABASE).$client;
  const device = await challenge(employee);
  expect(
    (
      await device.post("/api/auth/two-factor/verify-totp", {
        code: authenticatorCode(employee.totpURI),
        trustDevice: true,
      })
    ).status,
  ).toBe(200);
  // Another browser, stopped at the second factor with the old password.
  const pending = await challenge(employee);
  const reissued = await request("/api/auth/admin/set-user-password", {
    method: "POST",
    headers: { cookie: await adminCookie() },
    body: JSON.stringify({ userId, newPassword: "ReplacedPassword123!" }),
  });
  expect(reissued.status).toBe(200);
  const finished = await pending.post("/api/auth/two-factor/verify-totp", {
    code: authenticatorCode(employee.totpURI),
  });
  expect(finished.status).toBe(401);
  expect((await finished.json()).code).toBe("INVALID_TWO_FACTOR_COOKIE");
  // A routine reset keeps the person's factors, and a trusted device is one.
  const [{ trusted }] = await client`
    select count(*)::int as trusted from auth.verification
    where value = ${userId} and identifier like 'trust-device-%'`;
  expect(trusted).toBe(1);
});

test("a temporary password cannot leave a passkey behind", async () => {
  const employee = await issueAccount("PasskeyGuardPassword123!");
  const cookie = sessionCookie(
    await signIn(employee.email, employee.password),
  )!;
  const register = () =>
    request("/api/auth/passkey/verify-registration", {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify({ response: {} }),
    });
  const refused = await register();
  expect(refused.status).toBe(403);
  expect((await refused.json()).code).toBe("MUST_CHANGE_PASSWORD");
  // Once it is replaced, the request is the passkey plugin's to judge.
  await app.get<Database>(DATABASE).$client`
    update auth."user" set must_change_password = false where email = ${employee.email}`;
  const judged = await register();
  expect((await judged.json()).code).not.toBe("MUST_CHANGE_PASSWORD");
});

// Both run in one transaction that locks the person, so a session a waiting
// sign-in opens meanwhile is written only once it commits, after its deletes.
test.each(["offboarding", "factor recovery"])(
  "%s refuses a sign-in that reaches its second factor halfway through",
  async (operation) => {
    const employee = await enrolledEmployee("HalfwaySignInPassword123!");
    const userId = await userIdOf(employee.email);
    const database = app.get<Database>(DATABASE).$client;
    const send = (path: string, cookie: string, body: unknown) =>
      request(`/api/auth-management/${path}`, {
        method: "POST",
        headers: { cookie },
        body: JSON.stringify(body),
      });
    const note = {
      evidence: "HR callback and manager verified; case REC-306",
      identityVerified: true,
      reason: "Left the company; case REC-306",
    };
    let start = async () =>
      send(`users/${userId}/offboard`, await adminCookie("super-admin"), note);
    if (operation === "factor recovery") {
      const asked = await send(
        `users/${userId}/factor-recovery`,
        await adminCookie("super-admin"),
        note,
      );
      expect(asked.status).toBe(201);
      const { id } = (await asked.json()).data;
      start = async () =>
        send(
          `recoveries/${id}/approve`,
          await adminCookie("super-admin"),
          note,
        );
    }
    const pending = await challenge(employee);

    // Holding one of their sessions stops the operation where it ends them.
    const holder = await database.reserve();
    let held: Promise<Response> | undefined;
    let finished: Promise<Response> | undefined;
    try {
      await holder`begin`;
      await holder`select id from auth.session where user_id = ${userId} for update`;
      held = start();
      const waiting = async (count: number) => {
        for (let tries = 0; tries < 200; tries += 1) {
          const [{ blocked }] = await database`
            select count(*)::int as blocked from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`;
          if (blocked >= count) return;
          await Bun.sleep(25);
        }
        throw new Error("Nothing waited on the lock");
      };
      await waiting(1);
      finished = pending.post("/api/auth/two-factor/verify-totp", {
        code: authenticatorCode(employee.totpURI),
      });
      await waiting(2);
    } finally {
      await holder`rollback`;
      holder.release();
    }

    expect((await held!).status).toBe(201);
    expect((await finished!).status).toBe(401);
    const [{ sessions }] = await database`
      select count(*)::int as sessions from auth.session where user_id = ${userId}`;
    expect(sessions).toBe(0);
  },
);
