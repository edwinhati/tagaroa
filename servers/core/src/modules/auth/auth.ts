import { oauthProvider } from "@better-auth/oauth-provider";
import { passkey } from "@better-auth/passkey";
import { asObject } from "@repo/contracts";
import {
  ADMIN_ROLE_IDS,
  IDENTITY_ROLES,
  isPrivilegedRole,
  isSuperAdmin,
  PASSWORD_LENGTH,
  roleCan,
  USER_ADDITIONAL_FIELDS,
} from "@repo/contracts/identity";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import { betterAuth } from "better-auth/minimal";
import { openAPI } from "better-auth/plugins";
import { admin } from "better-auth/plugins/admin";
import { defaultAc } from "better-auth/plugins/admin/access";
import { bearer } from "better-auth/plugins/bearer";
import { haveIBeenPwned } from "better-auth/plugins/haveibeenpwned";
import { jwt } from "better-auth/plugins/jwt";
import { organization } from "better-auth/plugins/organization";
import { twoFactor } from "better-auth/plugins/two-factor";

import { ipAddressOptions } from "../../platform/http/rate-limit";
import {
  adminAuditEvent,
  type AuthAuditInput,
  authenticationAuditEvent,
  endedSessionAuditEvent,
} from "./audit-events";
import { doorSignOut } from "./door-sign-out";
import { type AuthRepository } from "./infrastructure/persistence/auth.persistence.module";
import {
  expiredTemporaryPassword,
  requestedRole,
  validateAdminWrite,
} from "./request-policy";
import { SESSION_POLICY, temporaryPasswordExpired } from "./session-policy";

export interface AuthConfig {
  /** What authenticator apps and passkey managers call this environment. */
  appName?: string;
  baseURL: string;
  nodeEnv: "development" | "production" | "test";
  passkeyOrigins: string | string[];
  passkeyRpId: string;
  recordAudit?: (event: AuthAuditInput) => Promise<void>;
  secret: string;
  /** The door's sign-in page, where OIDC sign-ins (NetBird) are sent. */
  signInURL: string;
  trustedOrigins: string[];
  /** Proxy hops skipped, right to left, in `X-Forwarded-For`. */
  trustedProxies?: string[];
}

interface TemporaryPasswordUpdate {
  mustChangePassword: boolean;
  temporaryPasswordExpiresAt: Date | null;
  userId: string;
}

const temporaryPasswordUpdate = (
  path: string,
  body: unknown,
  returned: unknown,
): TemporaryPasswordUpdate | undefined => {
  const response = asObject(returned);
  const request = asObject(body);
  const user = asObject(response?.user);

  if (path === "/admin/create-user" && typeof user?.id === "string") {
    return {
      mustChangePassword: true,
      temporaryPasswordExpiresAt: new Date(),
      userId: user.id,
    };
  }
  if (
    path === "/admin/set-user-password" &&
    response?.status === true &&
    typeof request?.userId === "string"
  ) {
    return {
      mustChangePassword: true,
      temporaryPasswordExpiresAt: new Date(),
      userId: request.userId,
    };
  }
  if (path === "/change-password" && typeof user?.id === "string") {
    return {
      mustChangePassword: false,
      temporaryPasswordExpiresAt: null,
      userId: user.id,
    };
  }
  return undefined;
};

export const applyTemporaryPasswordLifecycle = async (
  path: string,
  body: unknown,
  returned: unknown,
  updateUser: (
    userId: string,
    data: {
      mustChangePassword: boolean;
      temporaryPasswordExpiresAt: Date | null;
    },
  ) => Promise<unknown>,
  now: Date = new Date(),
): Promise<void> => {
  const update = temporaryPasswordUpdate(path, body, returned);
  if (!update) return;

  const temporaryPasswordExpiresAt = update.mustChangePassword
    ? new Date(now.getTime() + SESSION_POLICY.temporaryPasswordMs)
    : null;

  await updateUser(update.userId, {
    mustChangePassword: update.mustChangePassword,
    temporaryPasswordExpiresAt,
  });

  const user = asObject(asObject(returned)?.user);
  if (user?.id === update.userId) {
    user.mustChangePassword = update.mustChangePassword;
    user.temporaryPasswordExpiresAt = temporaryPasswordExpiresAt;
  }
};

/**
 * The live sessions past the cap, least recently used first. Expired rows are
 * ignored rather than deleted: they hold no slot, and purging them belongs to
 * Better Auth. `updatedAt` moves as a session is used, so a laptop opened daily
 * outlives an idle one that happened to sign in later.
 */
export const excessSessionTokens = (
  sessions: readonly {
    expiresAt: Date;
    impersonatedBy?: string | null;
    token: string;
    updatedAt: Date;
  }[],
  now: Date = new Date(),
  limit: number = SESSION_POLICY.concurrentSessions,
): string[] =>
  sessions
    // An operator's impersonation holds none of the person's own slots.
    .filter((session) => session.expiresAt > now && !session.impersonatedBy)
    .sort(
      (first, second) => second.updatedAt.getTime() - first.updatedAt.getTime(),
    )
    .slice(limit)
    .map((session) => session.token);

/**
 * Whether another app may be handed this person through OIDC. The apps hold a
 * session to the shell's admission rule (`isAdmitted`), but an OIDC client never
 * sees the door, so core holds it here: a temporary password is replaced and a
 * privileged role has MFA first, or the door finishes that before the client
 * hears anything.
 */
export const admittedForSignIn = (user: Record<string, unknown>): boolean =>
  user.mustChangePassword !== true &&
  (!isPrivilegedRole(roleOf(user)) || user.twoFactorEnabled === true);

/**
 * Whether a successful admin call means this operator may no longer act as
 * someone else: their sessions were ended, their account is shut or gone, or
 * their role no longer allows impersonation. An impersonation is a session of
 * the person impersonated, so ending the operator's own sessions leaves it.
 */
export const endsImpersonations = (
  path: string,
  body: unknown,
  returned: unknown,
): boolean => {
  if (returned instanceof Error) return false;
  const answer = asObject(returned);
  switch (path) {
    case "/admin/ban-user":
      return asObject(answer?.user)?.banned === true;
    case "/admin/set-user-password":
      return answer?.status === true;
    case "/admin/remove-user":
    case "/admin/revoke-user-sessions":
      return answer?.success === true;
    case "/admin/set-role":
    case "/admin/update-user": {
      const role = requestedRole(path, body);
      return (
        role !== undefined &&
        ![role]
          .flat()
          .some(
            (held) =>
              typeof held === "string" && roleCan(held, "user", "impersonate"),
          )
      );
    }
    default:
      return false;
  }
};

const roleOf = (user: Record<string, unknown> | undefined) =>
  typeof user?.role === "string" ? user.role : null;

// Clients are registered by an operator with scripts/oauth-client.ts, never over
// HTTP: no self-service registration, and no client CRUD on the public API host.
const OAUTH_CLIENT_ROUTES = [
  "/oauth2/register",
  "/oauth2/create-client",
  "/oauth2/get-client",
  "/oauth2/get-clients",
  "/oauth2/update-client",
  "/oauth2/client/rotate-secret",
  "/oauth2/delete-client",
];

const accessControlRoles = Object.fromEntries(
  IDENTITY_ROLES.map(({ id, permissions }) => [
    id,
    defaultAc.newRole({
      session: [...permissions.session],
      user: [...permissions.user],
    }),
  ]),
);

/**
 * An admin-created account starts on a password the employee did not choose and
 * that reached them by email, so it is marked as needing replacement. The flag is
 * not client-writable; it is cleared here once Better Auth accepts the change.
 */
export const createAuth = (repository: AuthRepository, config: AuthConfig) => {
  const afterAuthWrite = createAuthMiddleware(async (ctx) => {
    await applyTemporaryPasswordLifecycle(
      ctx.path,
      ctx.body,
      ctx.context.returned,
      (userId, data) => ctx.context.internalAdapter.updateUser(userId, data),
    );

    if (ctx.path === "/admin/create-user") {
      const user = asObject(asObject(ctx.context.returned)?.user);
      if (typeof user?.id === "string") {
        await ctx.context.internalAdapter.updateUser(user.id, {
          // Accounts are issued by an authenticated administrator. This is the
          // product's verification ceremony; the inaccessible new workspace
          // mailbox is never used as an onboarding prerequisite.
          emailVerified: true,
        });
        user.emailVerified = true;
      }
    }

    // A session token is a credential. An operator needs a session's id, device
    // and age to review or revoke it, never the secret that signs in as it.
    // Better Auth lists expired sessions too, which nobody is signed in with.
    if (ctx.path === "/admin/list-user-sessions") {
      const listed = asObject(ctx.context.returned);
      if (listed && Array.isArray(listed.sessions)) {
        listed.sessions = listed.sessions.filter(
          (session: { expiresAt: Date }) => session.expiresAt > new Date(),
        );
        for (const session of listed.sessions as unknown[])
          delete asObject(session)?.token;
      }
    }

    const signedIn = ctx.context.newSession;
    if (
      ctx.path === "/sign-in/email" &&
      signedIn &&
      temporaryPasswordExpired(signedIn.user)
    ) {
      await ctx.context.internalAdapter.deleteSession(signedIn.session.token);
      deleteSessionCookie(ctx);
      // Hooks after this one still run; two-factor's would answer the sign-in.
      ctx.context.setNewSession(null);
      throw expiredTemporaryPassword();
    }

    // A reissue means a lockout or a compromise, and a suspension shuts the
    // account, so neither leaves an old session or an app sign-in behind. An
    // `offline_access` refresh token outlives the sessions (ban-user deletes
    // them itself), and the OIDC provider mints from it without checking
    // `banned` or `admittedForSignIn`. A sign-in still waiting on its second
    // factor would open a session with the old password, so it ends too; trusted
    // devices stay. `IdentityOperationsService` does the same for an offboarding
    // and a factor recovery.
    const userId = asObject(ctx.body)?.userId;
    const reissued =
      ctx.path === "/admin/set-user-password" &&
      asObject(ctx.context.returned)?.status === true;
    const suspended =
      ctx.path === "/admin/ban-user" &&
      asObject(asObject(ctx.context.returned)?.user)?.banned === true;
    if (typeof userId === "string" && (reissued || suspended)) {
      // First, so none finishes after the sessions below are deleted.
      await ctx.context.adapter.deleteMany({
        model: "verification",
        where: [
          { field: "value", value: userId },
          { field: "identifier", operator: "starts_with", value: "2fa-" },
        ],
      });
      if (reissued)
        await ctx.context.internalAdapter.deleteUserSessions(userId);
      for (const model of ["oauthRefreshToken", "oauthAccessToken"])
        await ctx.context.adapter.deleteMany({
          model,
          where: [{ field: "userId", value: userId }],
        });
    }
    if (
      typeof userId === "string" &&
      endsImpersonations(ctx.path, ctx.body, ctx.context.returned)
    )
      await ctx.context.adapter.deleteMany({
        model: "session",
        where: [{ field: "impersonatedBy", value: userId }],
      });

    // A failed call is answered with its error, and the after hook still runs.
    // Nothing happened, so nothing is recorded.
    if (ctx.context.returned instanceof Error) return;

    const event = adminAuditEvent(ctx.path, ctx.body, ctx.context.returned);
    const actorId =
      ctx.context.newSession?.user.id ?? ctx.context.session?.user.id;
    const auditActorId = ctx.context.session?.user.id ?? actorId;
    if (event && auditActorId && config.recordAudit) {
      await config.recordAudit({ ...event, actorId: auditActorId });
    }
  });

  /**
   * What follows a sign-in that really happened. `hooks.after` is too early to
   * tell: it runs before every plugin's hook, so a password still waiting on its
   * second factor looks signed in there. This plugin is listed after
   * `twoFactor`, which by then has taken that session back, and before
   * `oauthProvider`, which may replace the answer with a redirect.
   */
  const settledSignIn = {
    id: "settled-sign-in",
    hooks: {
      after: [
        {
          matcher: () => true,
          handler: createAuthMiddleware(async (ctx) => {
            if (ctx.context.returned instanceof Error) return;
            const { internalAdapter, newSession, session } = ctx.context;

            // A person may hold three live sessions at once, so signing in on a
            // fourth device ends the one they touched longest ago.
            if (newSession && !newSession.session.impersonatedBy) {
              const excess = excessSessionTokens(
                await internalAdapter.listSessions(newSession.user.id, {
                  onlyActiveSessions: true,
                }),
              );
              if (excess.length > 0)
                await internalAdapter.deleteSessions(excess);
            }

            const event = authenticationAuditEvent(
              ctx.path,
              ctx.context.returned,
              newSession?.user.id ?? session?.user.id,
            );
            if (event && config.recordAudit) await config.recordAudit(event);

            // A second factor that opens a session where there was none finishes
            // a sign-in. Enrolling one uses the same route, but from a session.
            if (
              newSession &&
              !session &&
              ctx.path.startsWith("/two-factor/verify-")
            ) {
              await config.recordAudit?.({
                actorId: newSession.user.id,
                targetUserId: newSession.user.id,
                type: "user.signed-in",
              });
            }
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;

  // Deployed (HTTPS), every cookie is host-only on the API host: with no
  // Domain, dev.tagaroa.cc's never leaves it and tagaroa.cc's never reaches dev,
  // Multica or any other host under the zone. The apps call that host directly,
  // same-site, so it is sent to them all. `__Host-` makes the browser refuse a
  // same-named cookie planted with a Domain by a sibling host.
  const hostOnly = config.nodeEnv === "production";

  return betterAuth({
    advanced: {
      ...(hostOnly && {
        cookiePrefix: "__Host-better-auth",
        defaultCookieAttributes: { secure: true },
      }),
      database: {
        // Better Auth reads 100 rows, in no order, wherever it states no limit:
        // the sessions it ends, the units it takes someone out of. A row it never
        // read is access nobody ended. A number for the reason `membershipLimit` is.
        defaultFindManyLimit: Number.MAX_SAFE_INTEGER,
        generateId: () => crypto.randomUUID(),
        joins: repository.supportsJoins,
      },
      // The rate limiter keys on this IP. Behind Pangolin and Caddy the header
      // holds several hops, which Better Auth only resolves when it knows which
      // of them are ours; without that every client shares one bucket.
      ipAddress: ipAddressOptions(config.trustedProxies ?? []),
      // `__Host-` above replaces Better Auth's own `__Secure-` prefix.
      useSecureCookies: false,
    },
    appName: "Tagaroa",
    baseURL: config.baseURL,
    database: repository.adapter,
    // Revoking one session takes its token, which no operator may hold, and it
    // never checks whose session it is. Core's
    // `POST /auth-management/sessions/:sessionId/revoke` replaces it.
    // The JWT plugin's session-to-JWT route; tokens come from /oauth2/token.
    disabledPaths: [
      "/admin/revoke-user-session",
      "/token",
      ...OAUTH_CLIENT_ROUTES,
    ],
    databaseHooks: {
      session: {
        delete: {
          after: async (session, ctx) => {
            const event = endedSessionAuditEvent(ctx?.path, session);
            if (event && config.recordAudit) await config.recordAudit(event);
          },
        },
      },
    },
    hooks: {
      after: afterAuthWrite,
      before: validateAdminWrite,
    },
    emailAndPassword: {
      // Accounts are issued, never registered — in every environment, so that no
      // test or development shortcut depends on a door the product does not have.
      disableSignUp: true,
      enabled: true,
      maxPasswordLength: PASSWORD_LENGTH.max,
      minPasswordLength: PASSWORD_LENGTH.min,
    },
    plugins: [
      admin({
        adminRoles: [...ADMIN_ROLE_IDS],
        defaultRole: "user",
        roles: accessControlRoles,
      }),
      twoFactor({
        accountLockout: {
          durationSeconds: 15 * 60,
          enabled: true,
          maxFailedAttempts: 10,
        },
        backupCodeOptions: { storeBackupCodes: "encrypted" },
        issuer: config.appName ?? "Tagaroa",
        trustDeviceMaxAge: SESSION_POLICY.trustedDeviceDays * 24 * 60 * 60,
        twoFactorCookieMaxAge: SESSION_POLICY.twoFactorChallengeMinutes * 60,
      }),
      settledSignIn,
      passkey({
        authenticatorSelection: { userVerification: "required" },
        origin: config.passkeyOrigins,
        rpID: config.passkeyRpId,
        rpName: config.appName ?? "Tagaroa",
      }),
      // Lets the door finish onboarding with the signed `set-auth-token` from
      // sign-in when a cross-origin Set-Cookie was dropped (Brave/Safari) and no
      // session cookie is available for change-password. Signed only: a raw
      // session token, as stored, must never authenticate on its own.
      bearer({ requireSignature: true }),
      // Covers /admin/create-user and /admin/set-user-password among its default
      // paths, so an issued password is checked too. It calls a third party,
      // which no test should reach and no offline machine can.
      haveIBeenPwned({ enabled: config.nodeEnv === "production" }),
      openAPI({ disableDefaultReference: config.nodeEnv === "production" }),
      organization({
        allowUserToCreateOrganization: false,
        disableOrganizationDeletion: true,
        // A subsidiary is a whole operating company, not a customer account, so
        // it has no headcount cap; Better Auth's default refuses the 101st member.
        // A number rather than Infinity: it is also the default LIMIT on
        // Better Auth's member reads.
        membershipLimit: Number.MAX_SAFE_INTEGER,
        teams: { defaultTeam: { enabled: false }, enabled: true },
      }),
      // Signs ID tokens and publishes /jwks. RS256 is the one algorithm every
      // OIDC client verifies; NetBird's Dex among them.
      jwt({
        disableSettingJwtHeader: true,
        jwks: { keyPairConfig: { alg: "RS256", modulusLength: 2048 } },
      }),
      // Tagaroa as an OIDC provider (issuer `<BETTER_AUTH_URL>/api/auth`), so
      // NetBird signs people in at the door. Every client is first-party; the
      // door accepts consent for it rather than asking.
      oauthProvider({
        clientPrivileges: ({ user }) => isSuperAdmin(roleOf(user)),
        consentPage: config.signInURL,
        // Dex (NetBird) reads who signed in from the ID token, not userinfo.
        customIdTokenClaims: ({ scopes, user }) => ({
          ...(scopes.includes("email") && {
            email: user.email,
            email_verified: user.emailVerified,
          }),
          ...(scopes.includes("profile") && { name: user.name }),
        }),
        loginPage: config.signInURL,
        postLogin: {
          consentReferenceId: () => undefined,
          page: config.signInURL,
          shouldRedirect: ({ session, user }) => {
            // An operator acting as someone never signs in elsewhere as them.
            if (session.impersonatedBy) throw new APIError("FORBIDDEN");
            return !admittedForSignIn(user);
          },
        },
        resourcePrivileges: () => false,
        scopes: ["openid", "profile", "email", "offline_access"],
      }),
      // A sign-out the provider cannot finish on its own lands on the door.
      doorSignOut(config.signInURL),
    ],
    user: {
      additionalFields: USER_ADDITIONAL_FIELDS,
    },
    rateLimit: {
      enabled: config.nodeEnv !== "test",
      storage: "database",
    },
    session: { freshAge: SESSION_POLICY.freshAuthenticationMs / 1_000 },
    secret: config.secret,
    trustedOrigins: config.trustedOrigins,
  });
};

export type Auth = ReturnType<typeof createAuth>;
