# Core service — context

The NestJS + Bun HTTP server. Identity through Better Auth, Drizzle over PostgreSQL,
one Nest module per thing the service owns.

## Modules

A module is named after the question it answers, not the layer it sits in — `directory`
and `notification`, never `controllers` and `services`. The layers are _inside_ each
module, described below.

| Module           | Owns                                                                                                                                           |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth`           | Better Auth's configuration, its generated `auth` schema and the hooks on it; impersonation guards, factor recovery and the account lifecycle. |
| `access-control` | Business permissions, roles, scoped assignments, decisions, break-glass, business access reviews and team → domain bindings.                   |
| `audit`          | `AuditTrail`. The only writer of `auth_audit_event`.                                                                                           |
| `directory`      | The group as an admin sees it: positions, privileged access reviews, the dashboard and the personal-address read.                              |
| `hr`             | Frappe HR records → accounts and units: joiners issued and placed, transfers moved, leavers offboarded; the company links and pass status.     |
| `netbird`        | Subsidiaries and units → NetBird group membership, and suspension → a NetBird block (ADR 0006).                                                |
| `notification`   | Wording, the queue, delivery, receipts and suppression, on three channels.                                                                     |

## Layers inside a module

`access-control`, `directory`, `hr`, `netbird` and `notification` each hold the four directories below;
`audit` has no `presentation/`, because nothing reaches it over HTTP. The dependencies point
one way only, inwards:

| Layer             | Holds                                                        | May import        |
| ----------------- | ------------------------------------------------------------ | ----------------- |
| `domain/`         | Entities, value objects, pure rules, repository _interfaces_ | nothing else here |
| `application/`    | Use cases, one per operation; DTOs; the module's façade      | `domain/`         |
| `infrastructure/` | Drizzle repositories, provider adapters, config, schedulers  | both above        |
| `presentation/`   | Controllers: routing, roles, paths                           | `application/`    |

A port is an interface in `domain/` (or `application/ports/`) plus a `Symbol` token. Every
port is bound to its adapter in the module's `*.module.ts` and nowhere else, which is the
only file that decides the store is Postgres and the carriers are Resend, Twilio and Meta.

`auth` is deliberately **not** layered. Better Auth owns the identity model and
`bun run auth:schema` regenerates its schema wholesale, so a hand-written entity beside it
would be a second model a generator can silently invalidate. See ADR-0003.

Three things about the shape are worth knowing before adding to it:

- **A module exports tokens, not its classes.** `notification` exports
  `NOTIFICATION_SENDER`; `audit` exports `AUDIT_TRAIL`; `auth` exports `ACCOUNT_LIFECYCLE` and `ORG_STRUCTURE`;
  `access-control` exports `ACCESS_CONTROL`. `directory`, `hr` and `netbird` export nothing. A caller depends on the interface,
  so the day a module becomes its own service an HTTP or queue client is bound to the same
  token and no caller changes. Reaching past a façade into another module's use cases,
  entities or tables is the thing this arrangement exists to prevent.
- **Read and write are separate ports.** A repository loads and saves one aggregate and
  answers in entities. `NotificationQuery` filters, facets, counts and pages in the database
  and answers in rows. Keeping them apart is what stops the admin surface's paging being
  dragged through a domain model — and what would let the two be served by different stores.
- **Several tables changed as one act go through a unit of work.**
  `NotificationUnitOfWork.transaction()` hands the use case repositories already bound to
  the open transaction, so the application layer can open one without learning what a
  `Database` is. The repositories are the same classes bound outside a transaction; only the
  executor differs.

## Vocabulary

- **Subsidiary** — one company of the group: Better Auth's `organization`, the tenant. A
  person belongs to it through a **member** record. Users cannot create one and it is not
  deletable, and it has no member cap (`membershipLimit` lifts Better Auth's 100). Access assigned at this scope reaches every unit under it.
- **Unit** — a division, department or team inside one subsidiary, stored as a Better Auth
  team and joined through a **team member** record. It is never a tenant of its own and there
  is no default unit. Units form a tree (ADR 0005). A person sees the domains their own units
  are bound to (see **domain binding**); membership is not inherited. Access assigned on a unit
  reaches that unit and every unit below it, never above.
- **Domain binding** (`access_control.team_domain`) — the one working domain a team opens, or
  none. Slugs come from `WORKING_DOMAINS` in `@repo/contracts`; a team's name decides
  nothing. `GET /api/access-control/domains` answers the signed-in person's bindings, which is
  what `@repo/shell`'s `admit()` reads.
- **Group** — every subsidiary and team together. The thing an admin administers, as
  opposed to a single **subsidiary** or a **team** inside one.
- **Group directory** (`GetGroupDirectoryUseCase`) — the read of the whole group that Better Auth's
  own endpoints refuse, because they answer as the signed-in member and an admin's job is
  the teams they are not in.
- **Admin dashboard** (`AssembleAdminDashboardUseCase`) — the read model behind
  `apps/admin`'s front page, and the access review taken from it. Its rules are pure, in
  `directory/domain/`: `attentionFor`, `privilegedAccess` and `timeline` in `services/`, the
  review week in `reviewWeekStart` (`@repo/contracts/identity`, shared with business access
  reviews).
- **Timeline** — the dashboard's recent activity: the newest audit events. A sign-in is the
  event the trail recorded; a session adds only its IP address and is never an entry itself,
  because a password change or a second factor's enrolment opens one too.
- **Attention** — a fact about a person an operator should act on: a temporary password
  still unchanged, an address unverified for a week, membership of no team (`no-team`:
  subsidiary membership alone opens no working domain, so it is judged on team membership).
  A suspended account raises none; it is already the answer.
- **Suspended** — `isSuspended` (`@repo/contracts/identity`): `banned`, and not past
  `banExpires`. Better Auth lets someone in once a timed ban lapses but leaves `banned` true
  until they sign in, so a check for whether someone is kept out uses `isSuspended`.
  The last-super-admin guards, the security preflight and the check on who requested a
  factor recovery read `banned` itself, which only makes them stricter. Setting `banned`
  always revokes business grants, even when it was already set.
- **HR record** — a Frappe HR Employee, the record of who works here. It drives three
  things only: an ordinary account for an active employee who has none, offboarding on the
  relieving date of one who has left, and which subsidiary and unit an active one is in. A privileged account is never adopted or offboarded by
  the sync; a super-admin handles it by hand. Frappe reaches the service through a signed
  webhook (`POST /api/hr/webhooks/frappe`) and a periodic reconciler catches what a webhook
  missed. The reconciler lists every record first, so one that would change anything is read
  again on its turn: HR may have corrected it since. Inert until the four `FRAPPE_*` settings are set. See ADR 0004 and ADR 0005.
- **Employee link** (`hr.employee_account`) — which account belongs to which HR record, by
  Frappe's employee id rather than by address. One record, one account, both ways. It also
  holds where HR last placed them, which is all a transfer leaves.
- **Access review** — an operator's weekly confirmation that a grant is still intentional.
  The week starts Monday, UTC. Two kinds, in two modules:
  - **Privileged access review** (`directory.privileged_access_review`) — one privileged
    account, by identity role. Stale when the person's auth row has changed since, so a role
    edit returns them to the queue.
  - **Business access review** (`access_control.access_review`) — one access assignment or
    emergency grant, confirmed or flagged against a fingerprint of the grant. A changed grant
    is unreviewed again; an emergency grant is reviewed once; neither its holder nor its
    grantor may review it.
- **Permission** — a code-owned action such as `domain:administer`. Permission keys are
  deployed with the resource they protect; an operator cannot invent one in the database.
- **Access role** — a named bundle of business permissions. It is separate from Better
  Auth's identity roles, which decide who may operate the back office itself. It can be
  archived once none of its assignments is unrevoked and unexpired; the policy's
  `assignmentCount` counts exactly those. An archived role cannot be edited or archived
  again: either answers 404 and audits nothing, even when the archive lands between the
  request's read and its write.
- **Access assignment** — one person's access role at subsidiary or team scope. A
  subsidiary assignment reaches every unit; a unit assignment reaches the units below it. The row is
  retained when it expires, is revoked, loses membership, or no longer meets MFA policy,
  but no longer grants access. Membership deletion and suspension revoke business grants
  atomically through access-control-owned database triggers. Rejoining never revives them.
  A revoked assignment's expiry cannot be changed: the edit answers 404 and audits nothing,
  even when the revoke lands between the edit's read and its write.
- **Position** — a descriptive title and optional reporting manager at group or subsidiary
  scope. Positions explain the company hierarchy and never grant permissions. Frappe HR
  sets the subsidiary one for people it places (ADR 0005); the group one stays manual.
- **Break-glass elevation** — a super-admin's short, session-bound emergency grant for one
  permission and scope, with a reason. It expires after 15 minutes and every use is audited.
  Only an unexpired elevation can be ended early; ending an expired one answers 404 and
  leaves its end time, and the review taken of it, alone. `apps/admin` calls it
  **emergency access**.
- **Impersonation** — a super-admin's Better Auth session as another person
  (`session.impersonatedBy`). Under `/api/auth`, `request-policy.ts` lets it read,
  stop impersonating, sign in or out and switch the active subsidiary or team, and refuses
  every other write, the person's own profile, passkeys, two-factor and sessions included,
  with `IMPERSONATED_SESSION`; outside `/api/auth`, `SessionPolicyInterceptor` refuses
  every write it sends. `stop-impersonating` always answers, even while the target still
  has a temporary password or no second factor. The admin dashboard counts it neither as the
  person signing in nor as the person being active; the trail records it as the operator's act.
  It carries the other person's id, so ending the operator's own sessions does not reach it:
  `endsImpersonations` (`auth.ts`) and `endSessions` (`identity-operations.service.ts`) end it
  when the operator is suspended, deleted, offboarded, recovered or issued a new password, has
  every session revoked, or loses the role that allows it.
- **Temporary password** — one an administrator or the HR sync issued (`mustChangePassword`).
  `request-policy.ts` refuses an expired one, and one "replaced" by itself with
  `PASSWORD_UNCHANGED`: Better Auth would accept it as the change that clears the flag. It
  also refuses a new passkey while the password stands, which would outlive it.
- **Settled sign-in** — a sign-in with nothing left to prove. Better Auth runs `hooks.after`
  before every plugin's hook, so a password still waiting on its second factor looks signed in
  there. The `settled-sign-in` plugin in `auth.ts`, listed after `twoFactor`, is where a
  sign-in is audited and the three-session cap applied, counting live sessions only. Put anything that must follow a real
  sign-in there. To end sign-ins that are still waiting, delete their `verification` rows before the
  sessions; the other order lets one finish in between (`retire`, `auth.ts`).
- **Factor recovery** (`identity_operations.factor_recovery`) — a verified request to reset a
  person's second factor, with reason and evidence. A different super-admin from the one who
  requested it must approve it before it takes effect.
- **Account lifecycle** (`ACCOUNT_LIFECYCLE`) — `auth`'s façade for issuing and offboarding
  accounts, which is how `hr` acts on identity without reaching into Better Auth.
- **Org structure** (`ORG_STRUCTURE`) — `auth`'s façade for saving units and placing people in
  them, which is how `hr` copies Frappe's departments and moves people (ADR 0005).
- **Trusted origin** — the browser origin allowed to make cookie-authenticated writes.
  Better Auth enforces its own routes; Nest's `enableCsrfProtection()` (in `application.ts`)
  applies the same configured allowlist to every other route. Signed notification webhooks
  are excluded and remain at their signature boundary.
- **Audit trail** (`AuditTrail`) — who did what to whose access. It has a module of its own
  because it has three writers, `auth`, `access-control` and `directory`, and none should
  hold another's table. Callers hand over the fact; the id and the timestamp are the trail's. A person who leaves a
  subsidiary is recorded as losing it (`user.subsidiary.removed`), as someone removed is.
- **Wording** — a `notification.template` row. Versioned and published rather than edited in
  place, so correcting a typo never rewrites what someone already received. Only a draft is
  edited, discarded or published; publishing retires the live version in the same transaction.
  A draft discarded between the publish's read and its write answers 404, and one edited onto
  another key, channel or locale in that gap answers 409; either way the retired version is
  restored and nothing is audited.
- **Message** — one row in `notification.message`, which is both the queue and the log.
  Inserted in the caller's transaction; delivered later by the **dispatcher**. Its `payload`
  is rendered at enqueue and kept forever, so anything the wording declares a **secret**
  stays in it as a `{{name}}` placeholder and its value waits in `secrets` instead — cleared
  by the same statement that marks the message sent, suppressed or finally failed. The
  carrier reassembles the real text in memory; a row whose secrets are gone refuses to be
  sent again rather than deliver a literal placeholder. A value that itself reads like a
  placeholder (a display name of `{{password}}`) is held back the same way, so the
  reassembly cannot mistake it for the slot it names; values that only form one side by side
  (`{{pass` then `word}}`) are refused at enqueue.
- **Suppression** — a destination the workspace has stopped writing to, and why. Checked at
  enqueue and again at send, on the destination with its letter case folded
  (`Ana@x.test` and `ana@x.test` are one address). A receipt that matches a
  message raises it on that message's own destination, as it was sent, never on the form
  the provider reports (Meta's WhatsApp ID has no `+`, and can differ from the number
  sent); only an unmatched receipt falls back to the reported one, given its `+`. Phone
  numbers are meant to be sent in E.164 (`+628…`), but nothing enforces that yet.
- **Receipt** — one provider's word on one message: sent, delivered or bounced. Resend,
  Twilio and Meta post them to `POST /api/notifications/webhooks/:provider`, anonymous and
  verified against that provider's signing secret before a row is touched; an unconfigured
  secret fails the check. Receipts may arrive out of order, so a late one never demotes a
  message (`replaceableBy`). A hard bounce, complaint or opt-out also raises a
  **suppression** on that provider's channel, and so does a WhatsApp failure that ends the
  number's usefulness (Meta's 131026 undeliverable or 131021, reason `failed`); rate limits,
  the 24-hour window and other one-off failures bounce the message only, as do Resend's
  `email.failed` and `email.suppressed` (accepted, then never sent). `RecordReceiptsUseCase` decides what a receipt
  means; the controller only authenticates and parses.
- **Secret** — a template variable whose value must never be written down: `password`, on
  the two account templates. Declared on the **wording**, so a template carries its own
  hazard rather than the code guessing at one, and carried forward when that wording is
  edited. A wording can add secrets but never drop the code-owned ones: `account.issued`
  and `account.password-reset` always mask `password`, whatever their row says.
- **Channel** — email, SMS or WhatsApp. Each has a **carrier** (Resend, Twilio, Meta) and is
  **configured** only when this deployment holds its credentials. A configured channel really
  sends, in every environment; an unconfigured one writes to the log, which the admin surface
  says out loud — except in production, where it fails instead, because a message that
  quietly went nowhere is worse than one that failed.
- **Carrier** (`MessageCarrier`) — whoever actually takes a message out of the building.
  The one port here with more than one real implementation, which is what makes it a seam
  rather than an abstraction: Resend, Twilio, Meta and a console sender that stands in for
  whichever of them this deployment has no credentials for. A 2xx means the message was
  taken: Twilio and Meta have no idempotency key, so a reply that cannot be read is a send
  without a provider id, never a retry.
- **Dispatcher** — the timer, and only the timer. What a pass _does_ is `DrainQueueUseCase`;
  when a pass happens is a fact about this deployment. `NOTIFICATION_WORKER=0` turns it off,
  so moving it to its own process is a second entrypoint calling the same use case, and
  `for update skip locked` already makes two of them safe. A pass ends only once every message
  it claimed has settled, and none starts once shutdown has begun, so shutdown never cuts a
  send off before it is marked sent.

## Authorization changes

For new or changed API routes, follow [authorization declarations and denial tests](../../docs/agents/authorization.md). Undeclared Nest routes fail closed. Recovery, lifecycle and privileged-review procedures are in [access operations](../../docs/security/access-operations.md).

## Collections

Every listing route answers with ADR-0002's **collection**: `data`, `meta` and `links`.

- **Facet** — a filterable column whose values are also counted, so the surface can show
  what each option it is _not_ showing would give. A facet's own selection is left out of
  its own counts and applied to every other facet's; the search narrows everything.
- **`collectionOver(table, spec)`** in `platform/database/collection.ts` — declare a table's
  searchable columns, sortable columns and facets once, and `page()` does the rest. A new
  listing route is a declaration, not ninety lines of query shaping. Its rule is verified in
  `test/integration/collection.integration.ts`, against Postgres, because SQL semantics are
  the thing being asserted.
- **`pageCollection(rows, …)`** in `platform/http/collection.ts` — the same envelope over an
  array already in memory, but it only slices: a caller that declares sortable fields sorts
  the rows itself first. What the directory routes use, since their rows are assembled from
  several tables rather than read from one; the notification overview, whose channel and
  day rows are computed; and the template list, small enough to read whole and sort in
  memory.

## Where the tables live

`schema.registry.ts` re-exports every module's Drizzle schema, and `drizzle.config.ts`
points at it and lists each Postgres schema in `schemaFilter`: `access_control`, `auth`,
`directory`, `hr`, `identity_operations`, `netbird` and `notification`. The Postgres schema name and the Nest module need not match: `audit` owns
`auth_audit_event`, which stays in the `directory` Postgres schema where it was created.

`auth/operations.schema.ts` owns verified factor-recovery requests in the separate
`identity_operations` schema; it is hand-owned and is never a schema-generator target.

`auth`'s schema file is generated wholesale by `bun run auth:schema`. Never hand-edit it,
and never add a column to it — anything of ours goes in a schema we own.
An index on an `auth` table therefore lives in a custom migration (`drizzle-kit generate --custom`), not in
that file; `0002_session_activity_indexes.sql` indexes `auth.session` `created_at` and `expires_at` for the admin dashboard.

## Migrations

Never edit a migration in `drizzle/` once it is on `main`; add a new one. The migrator skips
edited files silently, and CI rejects the change. Rules for populated tables:
`docs/ops/migrations.md`.
