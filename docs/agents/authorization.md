# Authorization for API changes

When adding or changing a Nest route, declare its policy explicitly. The global access guard rejects routes with no declaration.

- Use `@Roles([...])` for group identity operations, with the narrowest role set.
- Use `@RequiresPermission({ permission, organizationParam, teamParam })` for domain business operations. Load the requested record and derive its subsidiary/team from stored data; verify it matches the route scope before returning or changing it. A caller-supplied scope is not proof of record ownership. `teamParam` is optional: without it the decision is subsidiary-wide (`teamId: null`), so only a subsidiary-scoped grant satisfies it, never a team-scoped one, even when the URL also carries a team id. A route whose parameters are missing, or whose session has no user or session id, is refused before any decision is made.
- Use `@SessionOnly()` for the signed-in person's own data or effective-access query. Derive the person from the session. Never accept another person's id as authority.
- Use `@AllowAnonymous()` only for a deliberately public endpoint or a provider webhook with signature verification. An authentication exemption requires a documented boundary and a negative test.

An impersonated session may only read: `SessionPolicyInterceptor` refuses its writes on every Nest route (with the temporary-password and privileged-MFA rules, all in `sessionRefusal`, `auth/session-policy.ts`), and `auth/request-policy.ts` allowlists what it may write under `/api/auth`: stopping the impersonation, signing in or out, and the active subsidiary or team. A new Better Auth endpoint that writes is refused until it is added there. `/admin/stop-impersonating` skips the temporary-password and privileged-MFA checks, so an operator can always leave. Better Auth hooks that need the caller resolve it with `requestSession` (same file), which also reads a bearer token. It reads the header exactly as the `bearer()` plugin does (`bearerToken`), and when the token resolves no session it judges the cookie's session instead, because that is the one the endpoint then acts as. A hook that reads `ctx.context.session` alone treats bearer requests as anonymous.

Better Auth runs hooks on the raw body, before the endpoint's schema turns fields into text: `userId: ["<id>"]` is still a list in the hook and becomes `"<id>"` in the endpoint. Never skip a check because a field is not text; refuse the request. `validateTextFields` (same file) does this for `userId`, `data.email` and `data.name` on every admin and organization route, so add any other converted field a check reads there. After upgrading Better Auth, search its routes for `z.coerce` and `String(`.

Better Auth's adapter reads only 100 rows, in no order, when a caller names no limit, so its own code can end some of a person's sessions or units and leave the rest. `defaultFindManyLimit` in `auth.ts` lifts that for every read; keep it. Its `listSessions` also answers expired sessions, which stay in the table: pass `onlyActiveSessions: true`, or filter by `expiresAt` as the `/admin/list-user-sessions` hook does.

The guard checks that a requested team belongs to the requested subsidiary before either normal permissions or emergency elevation can authorize it. Business identity roles do not bypass the permission decision. Subsidiary grants inherit across child teams; workspace admission still depends on team membership.

For each new business operation, test unauthenticated access, an authenticated person without permission, another subsidiary/team, a resource belonging to a different scope than the URL, expired/revoked grants, and an allowed request. Verify denied writes leave persisted data unchanged. Keep these tests in the existing unit or HTTP integration suites.

Operational ownership, recovery, employee lifecycle and review procedures live in [access operations](../security/access-operations.md). UI hiding does not replace server enforcement.
