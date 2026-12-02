import { describe, expect, test } from "bun:test";

import { SESSION_ACTIONS, USER_ACTIONS } from "@repo/contracts/identity";
import { authenticatorCode } from "@repo/test-support/totp";
import { memoryAdapter } from "better-auth/adapters/memory";
import { APIError, getIP } from "better-auth/api";
import { hashPassword } from "better-auth/crypto";
import { defaultStatements } from "better-auth/plugins/admin/access";

import {
  admittedForSignIn,
  applyTemporaryPasswordLifecycle,
  type AuthConfig,
  createAuth,
  endsImpersonations,
  excessSessionTokens,
} from "./auth";
import {
  createAuthMetadataRepository,
  typedSearch,
} from "./infrastructure/persistence/auth.persistence.module";

test("tracks the temporary-password lifecycle after successful requests", async () => {
  const updates: Array<
    [
      string,
      {
        mustChangePassword: boolean;
        temporaryPasswordExpiresAt: Date | null;
      },
    ]
  > = [];
  const updateUser = async (
    userId: string,
    data: {
      mustChangePassword: boolean;
      temporaryPasswordExpiresAt: Date | null;
    },
  ) => {
    updates.push([userId, data]);
  };

  const now = new Date("2026-09-01T12:00:00.000Z");
  const expiresAt = new Date("2026-09-02T12:00:00.000Z");
  const created = {
    user: {
      id: "new-user",
      mustChangePassword: false,
      temporaryPasswordExpiresAt: null as Date | null,
    },
  };
  await applyTemporaryPasswordLifecycle(
    "/admin/create-user",
    {},
    created,
    updateUser,
    now,
  );
  await applyTemporaryPasswordLifecycle(
    "/admin/set-user-password",
    { userId: "reset-user" },
    { status: true },
    updateUser,
    now,
  );
  const changed = {
    user: {
      id: "changed-user",
      mustChangePassword: true,
      temporaryPasswordExpiresAt: expiresAt as Date | null,
    },
  };
  await applyTemporaryPasswordLifecycle(
    "/change-password",
    {},
    changed,
    updateUser,
    now,
  );

  expect(updates).toEqual([
    [
      "new-user",
      { mustChangePassword: true, temporaryPasswordExpiresAt: expiresAt },
    ],
    [
      "reset-user",
      { mustChangePassword: true, temporaryPasswordExpiresAt: expiresAt },
    ],
    [
      "changed-user",
      { mustChangePassword: false, temporaryPasswordExpiresAt: null },
    ],
  ]);
  expect(created.user.mustChangePassword).toBe(true);
  expect(created.user.temporaryPasswordExpiresAt).toEqual(expiresAt);
  expect(changed.user.mustChangePassword).toBe(false);
  expect(changed.user.temporaryPasswordExpiresAt).toBeNull();
});

test("does not clear the flag after a rejected password change", async () => {
  let updated = false;

  await applyTemporaryPasswordLifecycle(
    "/change-password",
    {},
    new APIError("BAD_REQUEST", { message: "Wrong password" }),
    async () => {
      updated = true;
    },
  );

  expect(updated).toBe(false);
});

describe("excessSessionTokens", () => {
  const now = new Date(2026, 0, 8);
  const live = new Date(2026, 0, 15);
  const session = (token: string, day: number, expiresAt = live) => ({
    expiresAt,
    token,
    updatedAt: new Date(2026, 0, day),
  });

  test("drops the least recently used session past the cap", () => {
    expect(
      excessSessionTokens(
        [
          session("idle", 1),
          session("second", 2),
          session("third", 3),
          session("newest", 4),
        ],
        now,
      ),
    ).toEqual(["idle"]);
  });

  test("leaves a person at the cap alone", () => {
    expect(
      excessSessionTokens(
        [session("a", 1), session("b", 2), session("c", 3)],
        now,
      ),
    ).toEqual([]);
  });

  test("an operator's impersonation takes none of the person's slots", () => {
    expect(
      excessSessionTokens(
        [
          session("a", 1),
          session("b", 2),
          session("c", 3),
          { ...session("operator", 4), impersonatedBy: "operator-id" },
        ],
        now,
      ),
    ).toEqual([]);
  });

  // Expired rows linger until Better Auth purges them. Counting them would
  // evict the one session the person is actually using.
  test("ignores sessions that have already expired", () => {
    const expired = new Date(2026, 0, 2);

    expect(
      excessSessionTokens(
        [
          session("live-but-idle", 1),
          session("dead", 3, expired),
          session("also-dead", 4, expired),
          session("newest", 5),
        ],
        now,
      ),
    ).toEqual([]);
  });
});

const testConfig = {
  baseURL: "http://localhost:8080",
  nodeEnv: "test",
  passkeyOrigins: "http://localhost:3001",
  passkeyRpId: "localhost",
  secret: "test-secret-with-at-least-thirty-two-characters",
  signInURL: "http://localhost:3001",
  trustedOrigins: ["http://localhost:8080"],
} satisfies AuthConfig;

// `nodeEnv: "test"` is the one value that turns off the database-backed rate
// limiter, which lets the metadata-only repository serve handler-free tests.
// Any handler call under another nodeEnv reaches the adapter and throws.
test("exposes the Better Auth health endpoint", async () => {
  const auth = createAuth(createAuthMetadataRepository(), testConfig);

  const response = await auth.handler(
    new Request("http://localhost:8080/api/auth/ok"),
  );

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(auth.options.plugins?.map((plugin) => plugin.id)).toEqual([
    "admin",
    "two-factor",
    // After two-factor, which takes back an unfinished sign-in, and before
    // oauth-provider, which may replace the answer with a redirect.
    "settled-sign-in",
    "passkey",
    "bearer",
    "have-i-been-pwned",
    "open-api",
    "organization",
    "jwt",
    "oauth-provider",
    "door-sign-out",
  ]);
});

test("a sign-in is recorded, and held to the cap, only once its second factor passes", async () => {
  const now = new Date();
  const db: Record<string, Record<string, unknown>[]> = {
    account: [
      {
        accountId: "person",
        createdAt: now,
        id: "account",
        password: await hashPassword("password-123456"),
        providerId: "credential",
        updatedAt: now,
        userId: "person",
      },
    ],
    oauthAccessToken: [],
    oauthClient: [],
    oauthRefreshToken: [],
    session: [],
    twoFactor: [],
    user: [
      {
        createdAt: now,
        email: "person@tagaroa.test",
        emailVerified: true,
        id: "person",
        name: "Person",
        role: "user",
        twoFactorEnabled: false,
        updatedAt: now,
      },
    ],
    verification: [],
  };
  const recorded: string[] = [];
  const auth = createAuth(
    { adapter: memoryAdapter(db) as never, supportsJoins: false },
    {
      ...testConfig,
      recordAudit: async ({ type }) => void recorded.push(type),
    },
  );
  let cookies = new Map<string, string>();
  const post = async (path: string, body: object) => {
    const response = await auth.handler(
      new Request(`http://localhost:8080/api/auth${path}`, {
        body: JSON.stringify(body),
        headers: {
          "content-type": "application/json",
          cookie: [...cookies].map((pair) => pair.join("=")).join("; "),
          origin: "http://localhost:8080",
        },
        method: "POST",
      }),
    );
    expect(response.status, path).toBe(200);
    for (const line of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (value) cookies.set(name!, value);
      else cookies.delete(name!);
    }
    return response.json();
  };
  const credentials = {
    email: "person@tagaroa.test",
    password: "password-123456",
  };
  const tokens = () => db.session!.map(({ token }) => token).sort();

  await post("/sign-in/email", credentials);
  expect(recorded.splice(0)).toEqual(["user.signed-in"]);
  const { totpURI } = await post("/two-factor/enable", {
    method: "totp",
    password: credentials.password,
  });
  // Enrolling swaps the session for a new one, and is not a sign-in.
  const code = () => ({ code: authenticatorCode(totpURI) });
  await post("/two-factor/verify-totp", code());
  expect(recorded.splice(0)).toEqual(["user.two-factor.verified"]);

  for (const token of ["older", "oldest"]) {
    const updatedAt = new Date(token === "older" ? 2_000 : 1_000);
    db.session!.push({ ...db.session![0], id: token, token, updatedAt });
  }
  const held = tokens();
  cookies = new Map();
  await post("/sign-in/email", credentials);
  expect(tokens()).toEqual(held);
  expect(recorded).toEqual([]);

  await post("/two-factor/verify-totp", code());
  expect(recorded).toEqual(["user.two-factor.verified", "user.signed-in"]);
  expect(tokens()).toHaveLength(3);
  expect(tokens()).not.toContain("oldest");
});

// OIDC clients are an operator's script, never self-service on the public host.
test("serves no OAuth client management over HTTP", async () => {
  const auth = createAuth(createAuthMetadataRepository(), testConfig);
  for (const path of ["/oauth2/create-client", "/oauth2/register", "/token"]) {
    const response = await auth.handler(
      new Request(`http://localhost:8080/api/auth${path}`, {
        body: "{}",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:8080",
        },
        method: "POST",
      }),
    );
    expect(response.status, path).toBe(404);
  }
});

test("hands another app only someone the apps would admit", () => {
  expect(admittedForSignIn({ role: "user" })).toBe(true);
  expect(admittedForSignIn({ mustChangePassword: true, role: "user" })).toBe(
    false,
  );
  expect(admittedForSignIn({ role: "admin" })).toBe(false);
  expect(admittedForSignIn({ role: "admin", twoFactorEnabled: true })).toBe(
    true,
  );
});

// Pangolin forwards the client, Caddy appends Pangolin's hop. Walking right to
// left past the trusted hops lands on the client, never on what it claimed.
test("resolves the rate-limit IP to the client behind two trusted proxies", () => {
  const { options } = createAuth(createAuthMetadataRepository(), {
    ...testConfig,
    trustedProxies: ["172.18.0.0/16", "10.0.0.0/8"],
  });
  const ipFor = (forwardedFor: string) =>
    getIP(
      new Request("http://localhost:8080/api/auth/sign-in/email", {
        headers: { "x-forwarded-for": forwardedFor },
      }),
      options,
    );

  expect(ipFor("203.0.113.7, 10.0.0.4, 172.18.0.3")).toBe("203.0.113.7");
  expect(ipFor("198.51.100.66, 203.0.113.7, 10.0.0.4, 172.18.0.3")).toBe(
    "203.0.113.7",
  );
});

// Asserted on the options rather than through a request: rejecting a sign-up is
// Better Auth's own behaviour, and reaching it needs a real database. What is
// ours to get right is that no environment leaves the door open.
test("closes email sign-up in every environment", () => {
  for (const nodeEnv of ["development", "production", "test"] as const) {
    expect(
      createAuth(createAuthMetadataRepository(), { ...testConfig, nodeEnv })
        .options.emailAndPassword?.disableSignUp,
    ).toBe(true);
  }
});

test("grants break-glass to the super-admin role", () => {
  const { options } = createAuth(createAuthMetadataRepository(), testConfig);
  const adminPlugin = options.plugins?.find((plugin) => plugin.id === "admin");

  expect(adminPlugin?.options?.adminRoles).toEqual([
    "access-reviewer",
    "helpdesk",
    "admin",
    "super-admin",
  ]);
  expect(
    adminPlugin?.options?.roles?.["super-admin"]?.statements.user,
  ).toContain("impersonate-admins");
  expect(adminPlugin?.options?.roles?.admin?.statements.user).not.toContain(
    "impersonate",
  );
  expect(adminPlugin?.options?.roles?.admin?.statements.user).not.toContain(
    "set-role",
  );
  expect(adminPlugin?.options?.roles?.admin?.statements.user).not.toContain(
    "delete",
  );
});

test("the role catalog's statements are Better Auth's, so break-glass misses none", () => {
  expect([...USER_ACTIONS]).toEqual([...defaultStatements.user]);
  expect([...SESSION_ACTIONS]).toEqual([...defaultStatements.session]);
});

test("only a call that ends an operator's authority ends their impersonations", () => {
  const done = {
    "/admin/ban-user": { user: { banned: true } },
    "/admin/remove-user": { success: true },
    "/admin/revoke-user-sessions": { success: true },
    "/admin/set-user-password": { status: true },
  };
  for (const [path, returned] of Object.entries(done)) {
    expect(endsImpersonations(path, {}, returned), path).toBe(true);
    // A refused call is answered with its error, and the hook still runs.
    expect(endsImpersonations(path, {}, new APIError("FORBIDDEN"))).toBe(false);
    expect(endsImpersonations(path, {}, undefined)).toBe(false);
  }

  const role = (path: string, body: unknown) =>
    endsImpersonations(path, body, { id: "operator" });
  for (const [held, ends] of [
    ["user", true],
    ["admin", true],
    [["admin", "helpdesk"], true],
    ["super-admin", false],
    ["admin,super-admin", false],
    [["admin", "super-admin"], false],
  ] as const) {
    expect(role("/admin/set-role", { role: held })).toBe(ends);
    expect(role("/admin/update-user", { data: { role: held } })).toBe(ends);
  }
  expect(role("/admin/update-user", { data: { name: "Ada" } })).toBe(false);
  expect(
    endsImpersonations(
      "/admin/set-role",
      { role: "user" },
      new APIError("FORBIDDEN"),
    ),
  ).toBe(false);
  expect(endsImpersonations("/admin/unban-user", {}, { user: {} })).toBe(false);
});

test("only a person search is case-blind and literal", () => {
  const clause = (field: string, value: string, operator = "contains") =>
    ({ field, operator, value }) as never;
  expect(
    typedSearch("user", [clause("name", "Ana"), clause("email", "a_b%\\")]),
  ).toMatchObject([
    { mode: "insensitive", value: "Ana" },
    { mode: "insensitive", value: "a\\_b\\%\\\\" },
  ]);
  // The last-super-admin count reads roles this way, and means them exactly.
  for (const untouched of [
    clause("role", "super-admin"),
    clause("email", "a_b@x.test", "eq"),
  ])
    expect(typedSearch("user", [untouched])).toEqual([untouched]);
  const elsewhere = [clause("name", "a_b")];
  expect(typedSearch("organization", elsewhere)).toBe(elsewhere);
  expect(typedSearch("user", undefined)).toBeUndefined();
});
