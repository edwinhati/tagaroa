import { asObject } from "@repo/contracts";
import {
  canManageTarget,
  isPrivilegedRole,
  isSuperAdmin,
  mayRun,
  PASSWORD_LENGTH,
  REFUSAL_CODES,
} from "@repo/contracts/identity";
import {
  updateProfileBody,
  type UpdateProfileBody,
} from "@repo/contracts/requests/auth-management";
import {
  APIError,
  createAuthMiddleware,
  getAuthoritativeSessionFromCtx,
} from "better-auth/api";
import { setRequestCookie } from "better-auth/cookies";

import { carriesNul, NUL_REFUSED } from "../../platform/http/schema-validation";
import {
  isFresh,
  isRead,
  REFUSALS,
  temporaryPasswordExpired,
  temporaryPasswordRefusal,
} from "./session-policy";

/** What Better Auth's `before` hook refuses beyond its own checks. `validateAdminWrite` runs them all. */

/**
 * The admin routes that hand an employee a temporary password, and the field
 * each one carries it in.
 */
const TEMPORARY_PASSWORD_ROUTES = {
  "/admin/create-user": "password",
  "/admin/set-user-password": "newPassword",
} as const;

const temporaryPassword = (path: string, body: unknown): string | undefined => {
  const field =
    TEMPORARY_PASSWORD_ROUTES[path as keyof typeof TEMPORARY_PASSWORD_ROUTES];
  if (!field) return undefined;
  const password = asObject(body)?.[field];
  return typeof password === "string" ? password : undefined;
};

/**
 * Better Auth enforces the length rules on the routes an employee uses, not on
 * the admin routes that issue a password, so the same rules are applied here.
 * The breach check needs no help: `haveIBeenPwned` already covers both admin
 * paths by default.
 *
 * Better Auth also lets `create-user` omit the password, which issues an account
 * with no credential: nobody can sign in to it, it is still flagged to change a
 * password it never had, and onboarding has nothing to send (ADR 0001).
 */
export const validateTemporaryPassword = (
  path: string,
  body: unknown,
): void => {
  const password = temporaryPassword(path, body);
  if (password === undefined) {
    if (path !== "/admin/create-user") return;
    throw new APIError("BAD_REQUEST", {
      code: "PASSWORD_REQUIRED",
      message: "A temporary password is required to issue an account",
    });
  }

  if (password.length < PASSWORD_LENGTH.min) {
    throw new APIError("BAD_REQUEST", {
      code: "PASSWORD_TOO_SHORT",
      message: `Password must be at least ${PASSWORD_LENGTH.min} characters`,
    });
  }
  if (password.length > PASSWORD_LENGTH.max) {
    throw new APIError("BAD_REQUEST", {
      code: "PASSWORD_TOO_LONG",
      message: `Password must be at most ${PASSWORD_LENGTH.max} characters`,
    });
  }
};

/**
 * The routes carrying the address onboarding is delivered to, and whether one
 * is required there.
 *
 * `/admin/create-user` must have it. The message it triggers is the only one the
 * workspace sends to a member of staff, and it cannot go to the workspace
 * mailbox the account does not have yet — that is the loop
 * `docs/adr/0001-admin-managed-accounts.md` exists to prevent. An update may
 * leave the address alone, but may not replace it with nonsense.
 */
const PERSONAL_EMAIL_ROUTES = {
  "/admin/create-user": true,
  "/admin/update-user": false,
} as const;

/**
 * Deliberately loose. A pattern cannot tell a real mailbox from a plausible
 * one, and the delivery attempt is what actually answers that; this only
 * catches the address that was never an address.
 */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Better Auth does not validate additional fields, so a personal address would
 * otherwise arrive as anything at all — including missing, which would leave an
 * account issued and its holder with no way to hear about it.
 */
export const validatePersonalEmail = (path: string, body: unknown): void => {
  const required =
    PERSONAL_EMAIL_ROUTES[path as keyof typeof PERSONAL_EMAIL_ROUTES];
  if (required === undefined) return;

  const value = asObject(asObject(body)?.data)?.personalEmail;
  if (value === undefined || value === null) {
    if (!required) return;
    throw new APIError("BAD_REQUEST", {
      code: "PERSONAL_EMAIL_REQUIRED",
      message: "A personal email address is required to issue an account",
    });
  }

  if (typeof value !== "string" || !EMAIL_SHAPE.test(value)) {
    throw new APIError("BAD_REQUEST", {
      code: "PERSONAL_EMAIL_INVALID",
      message: "That is not a valid personal email address",
    });
  }

  // The workspace address itself would put the password in the one mailbox
  // the person cannot open yet. Issuing carries it beside `data`; an update
  // carries it in `data` only when it changes the sign-in address too, and
  // `enforceAdminPolicy` checks an update against the stored account.
  const workspace =
    asObject(body)?.email ?? asObject(asObject(body)?.data)?.email;
  if (sameAddress(workspace, value)) refusePersonalIsWorkspace();
};

const sameAddress = (a: unknown, b: unknown) =>
  typeof a === "string" &&
  typeof b === "string" &&
  a.trim().toLowerCase() === b.trim().toLowerCase();

const refusePersonalIsWorkspace = (): never => {
  throw new APIError("BAD_REQUEST", {
    code: "PERSONAL_EMAIL_IS_WORKSPACE",
    message:
      "The personal email must differ from the workspace address the account signs in with",
  });
};

/** The account fields `apps/admin` edits; the rest have flows of their own. */
const ADMIN_EDITABLE_USER_FIELDS = new Set([
  "email",
  "name",
  "personalEmail",
  "role",
]);

/**
 * Better Auth's `/admin/update-user` writes any column it is given, so without
 * this one admin could clear `twoFactorEnabled` or `mustChangePassword`.
 * `/admin/create-user` spreads `data` into the new row the same way, so an
 * account could be issued with `twoFactorEnabled` set and no factor behind it,
 * which every password sign-in then challenges for a code nobody can give.
 */
export const validateAdminUserUpdate = (path: string, body: unknown): void => {
  if (path !== "/admin/update-user" && path !== "/admin/create-user") return;
  const data = asObject(asObject(body)?.data) ?? {};
  if (Object.keys(data).every((key) => ADMIN_EDITABLE_USER_FIELDS.has(key)))
    return;
  throw new APIError("BAD_REQUEST", {
    code: "USER_FIELD_NOT_EDITABLE",
    message: "Only the name, email, personal email and role can be set.",
  });
};

/**
 * Better Auth turns these fields into text once its hooks have run: `["<id>"]`
 * becomes "<id>" there, but names nobody to a check here that expects text, so
 * the target, its ended sessions and the audit entry would all be skipped. A
 * name it writes as sent: a list or an object would be stored as its text, and
 * null refused by the column with a 500.
 */
export const validateTextFields = (path: string, body: unknown): void => {
  if (!path.startsWith("/admin/") && !path.startsWith("/organization/")) return;
  const request = asObject(body);
  const fields = {
    userId: request?.userId,
    "data.email": asObject(request?.data)?.email,
    "data.name": asObject(request?.data)?.name,
  };
  for (const [field, value] of Object.entries(fields)) {
    if (value === undefined || typeof value === "string") continue;
    throw new APIError("BAD_REQUEST", {
      code: "INVALID_REQUEST_VALUE",
      message: `${field} must be text.`,
    });
  }
};

/** Better Auth stores and looks up what it is sent, and Postgres refuses a NUL. */
export const refuseNul = (...values: unknown[]): void => {
  if (!carriesNul(values)) return;
  throw new APIError("BAD_REQUEST", {
    code: "INVALID_REQUEST_VALUE",
    message: NUL_REFUSED,
  });
};

export const expiredTemporaryPassword = () =>
  new APIError("FORBIDDEN", REFUSALS.temporaryPasswordExpired);

const TARGETED_ADMIN_ROUTES = new Set([
  "/admin/list-user-sessions",
  "/admin/set-role",
  "/admin/update-user",
  "/admin/ban-user",
  "/admin/unban-user",
  "/admin/remove-user",
  "/admin/set-user-password",
  "/admin/revoke-user-sessions",
  "/admin/impersonate-user",
]);

/** Whether a role change takes super-admin away from someone who holds it. */
export const removesSuperAdminRole = (
  currentRole: string | null | undefined,
  nextRole: unknown,
): boolean =>
  isSuperAdmin(currentRole) &&
  ![nextRole]
    .flat()
    .some((role) => typeof role === "string" && isSuperAdmin(role));

/**
 * The role a write asks for, read where Better Auth reads it: `create-user`
 * takes `role ?? data.role`, so a role in `data` is as much a grant as one
 * beside it.
 */
export const requestedRole = (path: string, body: unknown): unknown => {
  const request = asObject(body);
  if (path === "/admin/create-user") {
    return request?.role ?? asObject(request?.data)?.role;
  }
  if (path === "/admin/set-role") return request?.role;
  if (path === "/admin/update-user") return asObject(request?.data)?.role;
  return undefined;
};

/**
 * Whether the write takes an active super-admin out of service. One already
 * banned is not active, so removing or demoting them leaves the count alone,
 * as `keep_an_active_super_admin` (drizzle/0005) agrees.
 */
export const disablesActiveSuperAdmin = (
  path: string,
  body: unknown,
  target: Record<string, unknown>,
): boolean => {
  const role = typeof target.role === "string" ? target.role : undefined;
  if (!isSuperAdmin(role) || target.banned === true) return false;
  if (path === "/admin/ban-user" || path === "/admin/remove-user") return true;
  const next = requestedRole(path, body);
  return next !== undefined && removesSuperAdminRole(role, next);
};

const containsPrivilegedRole = (role: unknown): boolean =>
  Array.isArray(role)
    ? role.some((value) =>
        typeof value === "string" ? isPrivilegedRole(value) : false,
      )
    : typeof role === "string" && isPrivilegedRole(role);

/**
 * What an impersonated session may still reach: reads, and the way back out.
 * It acts as its target with the target's MFA state and a fresh `createdAt`, so
 * every other write would be recorded as the impersonated person. Kept as an
 * allowlist so a new Better Auth endpoint is refused until it is judged.
 */
const IMPERSONATION_ADMIN_ROUTES = new Set([
  "/admin/stop-impersonating",
  "/admin/list-users",
  "/admin/get-user",
  "/admin/list-user-sessions",
  "/admin/has-permission",
]);

const IMPERSONATION_ORGANIZATION_ROUTES = new Set([
  "/organization/set-active",
  "/organization/set-active-team",
  "/organization/has-permission",
  "/organization/check-slug",
]);

/**
 * The writes left open outside those two groups: signing in as oneself and
 * signing out. Everything else there changes the person's own account, and a
 * passkey registered that way would sign in as them after the impersonation.
 */
const IMPERSONATION_ACCOUNT_WRITES = new Set([
  "/oauth2/end-session",
  "/passkey/verify-authentication",
  "/sign-in/email",
  "/sign-out",
]);

const isImpersonated = (session: { session?: unknown } | null): boolean =>
  Boolean(asObject(session?.session)?.impersonatedBy);

const refuseImpersonation = (): never => {
  throw new APIError("FORBIDDEN", REFUSALS.impersonated);
};

/**
 * The signed token bearer's plugin would swap in for the cookie, read exactly
 * as it reads the header: "Bearer " with one space, then the trimmed rest, and
 * only a dotted (signed) token. Any other spelling it ignores, so the cookie's
 * session is the one the endpoint acts as.
 */
export const bearerToken = (header: string | null | undefined): string => {
  if (header?.slice(0, 7).toLowerCase() !== "bearer ") return "";
  const token = header.slice(7).trim();
  if (!token.includes(".")) return "";
  return token.includes("%") ? decoded(token) : token;
};

/**
 * The session the endpoint will act as. Bearer's plugin hook turns the header
 * into a cookie only after these hooks run, so the same swap is made here.
 */
const requestSession = async (
  ctx: Parameters<typeof getAuthoritativeSessionFromCtx>[0],
) => {
  if (ctx.context.session) return ctx.context.session;
  const token = bearerToken(
    ctx.request?.headers.get("authorization") ||
      ctx.headers?.get("authorization"),
  );
  if (!token) return getAuthoritativeSessionFromCtx(ctx);
  const headers = new Headers(ctx.request?.headers ?? ctx.headers);
  setRequestCookie(headers, ctx.context.authCookies.sessionToken.name, token);
  // A token that signs in as nobody (a bad signature, an ended session) is
  // one bearer leaves alone or one the endpoint refuses; either way the
  // cookie's session is what may act, so it is the one judged.
  return (
    (await getAuthoritativeSessionFromCtx({ ...ctx, headers })) ??
    getAuthoritativeSessionFromCtx(ctx)
  );
};

const decoded = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/** Better Auth hashes the NFKC form, so two spellings of it are one password. */
const samePassword = (a: unknown, b: unknown) =>
  typeof a === "string" &&
  typeof b === "string" &&
  a.normalize("NFKC") === b.normalize("NFKC");

/**
 * An expired temporary password cannot be replaced by its holder, and a live one
 * is not replaced by itself: others have seen it, and Better Auth would take the
 * same password as the change that clears `mustChangePassword`.
 */
const refuseTemporaryPasswordChange = createAuthMiddleware(async (ctx) => {
  if (ctx.path !== "/change-password") return;
  const user = (await requestSession(ctx))?.user;
  if (temporaryPasswordExpired(user)) throw expiredTemporaryPassword();
  const body = asObject(ctx.body);
  if (
    user?.mustChangePassword === true &&
    samePassword(body?.newPassword, body?.currentPassword)
  )
    throw new APIError("BAD_REQUEST", {
      code: "PASSWORD_UNCHANGED",
      message: "Choose something different from the temporary password.",
    });
});

/**
 * Others have seen a temporary password. A passkey added while it stands would
 * keep signing them in after the person replaces it.
 */
const refuseTemporaryPasskey = createAuthMiddleware(async (ctx) => {
  if (ctx.path !== "/passkey/verify-registration") return;
  const temporary = temporaryPasswordRefusal((await requestSession(ctx))?.user);
  if (temporary) throw new APIError("FORBIDDEN", temporary);
});

/** Admin and organization routes are judged by the two policies below. */
const refuseImpersonatedAccountWrite = createAuthMiddleware(async (ctx) => {
  if (
    !ctx.request ||
    isRead(ctx.request.method) ||
    ctx.path.startsWith("/admin/") ||
    ctx.path.startsWith("/organization/") ||
    IMPERSONATION_ACCOUNT_WRITES.has(ctx.path)
  )
    return;
  if (isImpersonated(await requestSession(ctx))) refuseImpersonation();
});

const enforceAdminPolicy = createAuthMiddleware(async (ctx) => {
  if (!ctx.path.startsWith("/admin/")) return;
  // The way back out: the target's temporary password or missing MFA, judged
  // below, must not hold the operator in their account.
  if (ctx.path === "/admin/stop-impersonating") return;

  const session = await requestSession(ctx);
  if (!session) return;

  if (isImpersonated(session) && !IMPERSONATION_ADMIN_ROUTES.has(ctx.path))
    refuseImpersonation();

  const temporary = temporaryPasswordRefusal(session.user);
  if (temporary) throw new APIError("FORBIDDEN", temporary);

  const actorRole = session.user.role;
  const actorIsSuperAdmin = isSuperAdmin(actorRole);
  if (isPrivilegedRole(actorRole) && !session.user.twoFactorEnabled) {
    throw new APIError("FORBIDDEN", REFUSALS.privilegedTwoFactor);
  }

  if (
    containsPrivilegedRole(requestedRole(ctx.path, ctx.body)) &&
    !actorIsSuperAdmin
  ) {
    throw new APIError("FORBIDDEN", {
      code: "SUPER_ADMIN_REQUIRED",
      message: "Only a super administrator can grant privileged roles.",
    });
  }
  if (
    containsPrivilegedRole(requestedRole(ctx.path, ctx.body)) &&
    !isFresh(session.session.createdAt)
  ) {
    throw new APIError("FORBIDDEN", {
      code: REFUSAL_CODES.sessionNotFresh,
      message: "Sign in again before granting privileged access.",
    });
  }

  if (
    [
      "/admin/set-user-password",
      "/admin/impersonate-user",
      "/admin/remove-user",
    ].includes(ctx.path) &&
    !isFresh(session.session.createdAt)
  ) {
    throw new APIError("FORBIDDEN", {
      code: REFUSAL_CODES.sessionNotFresh,
      message:
        "Sign in again before recovering, impersonating, or deleting an account.",
    });
  }

  if (!TARGETED_ADMIN_ROUTES.has(ctx.path)) return;
  const userId = asObject(ctx.body)?.userId;
  if (typeof userId !== "string") return;
  const target = await ctx.context.internalAdapter.findUserById(userId);
  if (!target) return;

  // An edit may change only one of the two addresses: the other is the stored
  // one, so a lone `personalEmail` equal to the sign-in address (or the
  // reverse) is refused as an edit setting both would be. A null personal
  // address clears it, so there is then nothing to compare.
  const edited = asObject(asObject(ctx.body)?.data);
  if (
    ctx.path === "/admin/update-user" &&
    edited &&
    ("email" in edited || "personalEmail" in edited) &&
    sameAddress(
      edited.email ?? target.email,
      edited.personalEmail === undefined
        ? asObject(target)?.personalEmail
        : edited.personalEmail,
    )
  ) {
    refusePersonalIsWorkspace();
  }
  const targetRole = asObject(target)?.role;
  const normalizedTargetRole =
    typeof targetRole === "string" ? targetRole : undefined;

  if (!canManageTarget(actorRole, normalizedTargetRole)) {
    throw new APIError("FORBIDDEN", REFUSALS.privilegedTarget);
  }

  if (disablesActiveSuperAdmin(ctx.path, ctx.body, asObject(target) ?? {})) {
    // Count as `keep_an_active_super_admin` (drizzle/0005) does: a role token
    // `isSuperAdmin` accepts, and NULL `banned` as active. The adapter has
    // neither a token match nor `is not true`, so `contains` only narrows the
    // read and one read is counted here, never two moments.
    // ponytail: reads at most 1000 candidates; past that the count falls short
    // and refuses a write the trigger would allow, never the other way round.
    const candidates = await ctx.context.internalAdapter.listUsers(
      1000,
      undefined,
      undefined,
      [{ field: "role", operator: "contains", value: "super-admin" }],
    );
    const active = candidates.filter((candidate) => {
      const fields = asObject(candidate) ?? {};
      return (
        typeof fields.role === "string" &&
        isSuperAdmin(fields.role) &&
        fields.banned !== true
      );
    }).length;
    if (active <= 1) {
      throw new APIError("BAD_REQUEST", {
        code: "LAST_SUPER_ADMIN",
        message: "The last active super administrator cannot be removed.",
      });
    }
  }
});

const PERSONAL_ORGANIZATION_ROUTES = new Set([
  "/organization/set-active",
  "/organization/set-active-team",
  "/organization/has-permission",
  "/organization/check-slug",
  "/organization/leave",
]);

/**
 * The writes a browser may send to Better Auth's organization routes, each one
 * recorded by `adminAuditEvent`. Every other write — invitations, member roles,
 * creating a team — is refused: `apps/admin` creates subsidiaries, teams and
 * members, and changes team rosters, through the audited `auth-management`
 * routes, and nobody is invited.
 * Those routes call Better Auth in-process, without a request, so this check
 * does not reach them.
 */
const DIRECT_ORGANIZATION_WRITES = new Set([
  "/organization/add-member",
  "/organization/add-team-member",
  "/organization/remove-member",
  "/organization/remove-team",
  "/organization/remove-team-member",
  "/organization/update",
  "/organization/update-team",
]);

const enforceOrganizationWrite = createAuthMiddleware(async (ctx) => {
  if (!ctx.path.startsWith("/organization/") || !ctx.request) return;
  const session = await requestSession(ctx);
  const temporary = temporaryPasswordRefusal(session?.user);
  if (temporary) throw new APIError("FORBIDDEN", temporary);
  if (isRead(ctx.request.method)) return;
  if (
    isImpersonated(session) &&
    !IMPERSONATION_ORGANIZATION_ROUTES.has(ctx.path)
  )
    refuseImpersonation();
  if (PERSONAL_ORGANIZATION_ROUTES.has(ctx.path)) return;
  if (!session || !mayRun(session.user.role, "administer")) {
    throw new APIError("FORBIDDEN", {
      code: "IDENTITY_ADMIN_REQUIRED",
      message:
        "Only an identity administrator can change subsidiaries, teams or membership.",
    });
  }
  if (!session.user.twoFactorEnabled) {
    throw new APIError("FORBIDDEN", {
      code: "PRIVILEGED_TWO_FACTOR_REQUIRED",
      message: "Set up two-factor authentication before changing access.",
    });
  }
  if (!DIRECT_ORGANIZATION_WRITES.has(ctx.path)) {
    throw new APIError("FORBIDDEN", {
      code: "ORGANIZATION_WRITE_NOT_AVAILABLE",
      message: "This subsidiary change is not available.",
    });
  }
  if (
    ctx.path === "/organization/add-member" &&
    asObject(ctx.body)?.role !== "member"
  ) {
    throw new APIError("FORBIDDEN", {
      code: "SUBSIDIARY_ROLE_NOT_ASSIGNABLE",
      message: "Group administrators may add standard subsidiary members only.",
    });
  }
});

/**
 * Better Auth's self-service `/update-user` writes any `input: true` field,
 * the admin-set personal address included, so it is held to the display name.
 */
export const validateProfileUpdate = (
  path: string,
  body: unknown,
): UpdateProfileBody | undefined => {
  if (path !== "/update-user") return undefined;
  const result = updateProfileBody.safeParse(body);
  if (result.success) return result.data;
  throw new APIError("BAD_REQUEST", {
    code: "PROFILE_FIELD_NOT_EDITABLE",
    message: result.error.issues[0]!.message,
  });
};

export const validateAdminWrite = createAuthMiddleware(async (ctx) => {
  refuseNul(ctx.body, ctx.query, ctx.params);
  validateTextFields(ctx.path, ctx.body);
  validateTemporaryPassword(ctx.path, ctx.body);
  validatePersonalEmail(ctx.path, ctx.body);
  validateAdminUserUpdate(ctx.path, ctx.body);
  const profile = validateProfileUpdate(ctx.path, ctx.body);
  await refuseImpersonatedAccountWrite(ctx);
  await refuseTemporaryPasswordChange(ctx);
  await refuseTemporaryPasskey(ctx);
  await enforceAdminPolicy(ctx);
  await enforceOrganizationWrite(ctx);
  if (profile) return { context: { body: profile } };
});
