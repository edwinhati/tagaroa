# @servers/core

## 0.4.4

### Patch Changes

- 057d720: ISSUE-350: `/admin/create-user` now refuses a request without a temporary password (`PASSWORD_REQUIRED`). Better Auth accepted one and issued an account with no credential: nobody could sign in to it, it was still flagged to change a password it never had, and the admin was told no personal address had been given.

## 0.4.3

### Patch Changes

- 1975402: ISSUE-334: Core records how each Frappe HR pass went, lists Frappe's companies, and lets a super-admin choose which company a subsidiary syncs from. The choice is audited and starts a pass at once.
- 7a765ef: ISSUE-340: Two people linking the same Frappe HR company, or the same subsidiary, at the same moment now get a 409 telling the second to reload, instead of a server error.
- 684c728: ISSUE-337: Corrected the HR link request's doc comment, which named `PUT /hr/companies` instead of `PUT /hr/links`. No behaviour changes.
- e4685a0: ISSUE-343: A Frappe HR company moved to another subsidiary gets its departments as units there, and its people are placed in them. Before, every employee in a department failed to sync after the move, because the sync kept placing them in the old subsidiary's unit.
- f293f46: ISSUE-346: A Frappe HR pass that stops on anything but a Frappe error now logs what kind of error stopped it, as the admin console's "core's log has the reason" promises. Only the error's kind is logged, never its message.
- d3d595c: ISSUE-336: Core answers the Frappe HR record a person's account is linked to, read from Frappe at that moment, with work fields only.
- 202bbc7: ISSUE-344: Frappe HR: the hourly pass no longer puts back a title or manager that a webhook changed while the pass was running. A listed record that would change a position is read again first.
- 62d73db: ISSUE-338: For people Frappe HR places, their Designation becomes the title of their position in the subsidiary and their Reports To its manager. A record with no designation leaves the position alone.
- 6025f9d: ISSUE-339: A super-admin can start a Frappe HR pass at once instead of waiting for the hourly one.
- 042da49: ISSUE-330: Show an email that Resend accepted but never sent (failed or suppressed) as bounced in the delivery log, instead of leaving it as sent.

## 0.4.2

### Patch Changes

- b4a7f61: ISSUE-326: Setting a person's name to something that is not text, such as null, is refused as invalid instead of failing with a server error or being saved as "5".
- b4a7f61: ISSUE-326: Paging through People shows every person exactly once, even when many share a role or a name.
- 6cb1aac: ISSUE-325: An SMS or WhatsApp message the provider accepted is no longer sent again when its reply cannot be read. Core no longer starts a NetBird sync while it is shutting down, which could cut one off halfway.
- 8a930c7: ISSUE-324: A date outside the years 1 to 9999, in an assignment's expiry or a template edit, is refused as invalid instead of failing with a server error.

## 0.4.1

### Patch Changes

- 416d895: ISSUE-316: Text with a null character is refused with a clear error instead of failing as a server error.
- ea9df6e: ISSUE-317: Resetting a password still shows the new password when the person's personal address cannot be read, and the activity filter finds an event by the action it shows.
- 4fa2307: ISSUE-319: A message the provider accepted is no longer recorded as undeliverable when saving that fails. A request to `/api/auth-management` that does not declare its length is no longer refused.
- f3a0f4c: ISSUE-320: The NetBird sync stays quick as the company grows: it no longer searches every membership again for each person.
- b6b033f: ISSUE-322: Three limits now hold past 100 rows: the three-session cap, "End other sessions", and leaving a subsidiary's units. An operator's "Active sessions" list shows live sessions only.

## 0.4.0

### Minor Changes

- 9b43cc1: ISSUE-309: NetBird groups can be assigned to a subsidiary or unit, and core keeps every linked person's NetBird groups and block in step with their memberships, suspension and deletion (ADR 0006). Off until `NETBIRD_URL` and `NETBIRD_API_TOKEN` are set. The activity log names the new events; the other apps only rebuild with the shared contracts.

### Patch Changes

- 30aaab9: ISSUE-306: An admin or subsidiary request that sends a person's id as a list is refused. Before, it skipped the rule that only a super administrator may act on a privileged account, ended no sessions and was not recorded: helpdesk could reset a super administrator's password.
- ca0bda8: ISSUE-304: Wording written on Windows keeps its paragraphs in the email, and new text in the template editor no longer uses two characters per line break, which an SMS pays for.
- 41fcf48: ISSUE-308: The hourly HR sync reads an employee again before changing anything, so a correction made in HR while the sync runs is no longer undone.
- 8436535: ISSUE-305: Suspending, offboarding, deleting or recovering an operator, issuing them a new password, revoking all their sessions, or taking away the role that allows impersonation now also ends any session they opened as someone else. Before, that session kept working until it expired.
- ca0bda8: ISSUE-304: Impersonating someone no longer shows in the activity list as them signing in, and no longer counts as them being active.
- 3211a5d: ISSUE-310: A timed suspension that has run out no longer counts as a suspension: the person can be offboarded, by HR or by hand, recover their factors and be reviewed. Suspending them again revokes the access granted since. The theme switch works when the browser blocks storage.
- e7fdf57: ISSUE-307: A person leaving a subsidiary by themselves is now recorded in recent activity, as removing them already was.
- 6b27ed8: ISSUE-309: Subsidiaries lets a super-admin choose NetBird groups for a subsidiary and for each unit, shows when NetBird last synced, and warns when the sync is failing or has stalled. A person's Access tab shows which NetBird groups reach them and why. Until core has its NetBird settings, unit rows stay hidden and the rest says the sync is off.
- 3ce14bd: ISSUE-313: Restoring someone while NetBird refuses the unblock no longer leaves them blocked there for good: the unblock is tried again until NetBird takes it. The activity list names the NetBird sync for the changes it makes, instead of "Deleted operator".
- 135d026: ISSUE-312: Removing a NetBird group's last assignment now takes it from everyone Tagaroa gave it to; before, they kept the access. Someone whose timed suspension has run out is unblocked in NetBird, two people assigning groups to the same place at once no longer leave both choices, and a failed pass says when NetBird could not be reached.
- 7e30f7a: ISSUE-309: The NetBird sync links every NetBird user with a person's verified email to their account, not only when exactly one has it. NetBird keeps a separate user for each way someone signs in (a NetBird password, or their Tagaroa account), so people with both were never linked; now a suspension blocks all of them. Core's read of a person's network access lists all their linked NetBird users, and each audited NetBird change names the NetBird user it changed.
- e7fdf57: ISSUE-307: If one message's result cannot be saved, the service still waits for the other messages it is sending before it shuts down. Before, one could be sent twice.
- e7fdf57: ISSUE-307: Offboarding someone now also refuses a sign-in that was waiting on its second factor and is finished while the offboarding runs. Before, it could leave a suspended person signed in.
- 8436535: ISSUE-305: Recent activity lists a sign-in once. It was listed twice, and changing a password or setting up an authenticator showed as a sign-in.
- 30aaab9: ISSUE-306: Ending all your other sessions is now recorded in recent activity, as ending one already was.
- 8436535: ISSUE-305: The People search ignores upper and lower case, and takes `%` and `_` as the characters typed.
- 30aaab9: ISSUE-306: A new password or a suspension now also ends a sign-in still waiting on its second factor. Before, the old password could finish it for ten minutes. A passkey can no longer be added while a temporary password stands, where it would outlive it.
- ca0bda8: ISSUE-304: A password typed without its second factor no longer ends one of the person's three sessions, and is no longer recorded as a sign-in; the sign-in is recorded when the second factor passes. The same holds for an expired temporary password. A search that contains a NUL character no longer answers 500.
- 8436535: ISSUE-305: A temporary password can no longer be "replaced" by the same password. Only the sign-in page refused it before, so a direct request kept a password other people had seen.

## 0.3.1

### Patch Changes

- abc2625: ISSUE-302: An administrator can change someone's sign-in address to their personal one while clearing the personal one in the same edit. It was refused as if both addresses were still the same.
- 95b05c0: ISSUE-282: The Frappe HR sync now builds units from each mapped company's Department tree and places active employees in their subsidiary and department's unit. A transfer in HR moves them, leaving only where HR last put them. Companies are mapped in `hr.company_subsidiary`; see docs/security/frappe-hr-setup.md.
- 413a1da: ISSUE-301: A super administrator impersonating someone can no longer change that person's own account: their name, password, passkeys, two-factor setup, sessions or app consents. Before, only administration and subsidiary writes were refused, so a passkey added while impersonating kept signing in as that person, and the trail named them as the one who added it.
- abc2625: ISSUE-302: "Return to your account" now works even when that person still has a temporary password or no second factor, and its notice also shows in the back office and on the sign-in page.
- 413a1da: ISSUE-301: Issuing a new password, or approving a factor recovery, now also ends the person's sign-ins to apps that use Tagaroa (NetBird). Before, an `offline_access` refresh token kept working after their sessions were ended.

## 0.3.0

### Minor Changes

- 5a02849: ISSUE-282: Teams can now sit in a tree of units (division, department, team) inside a subsidiary, and a business grant or emergency elevation on a unit reaches every unit below it. Existing teams become top-level units, so nothing changes for them until a parent is set. See ADR 0005.

### Patch Changes

- 6e77452: ISSUE-276: Apply the administration policy to the session a request actually acts as when it also carries a bearer header Better Auth ignores (a bad signature, or a tab after "Bearer"), instead of skipping the policy or judging the wrong session.
- d42438e: ISSUE-297: Suspending or offboarding someone now also ends their sign-ins to apps that use Tagaroa (NetBird). Before, an `offline_access` refresh token kept working after the person's sessions were deleted, so the app could keep getting new tokens for an account that was locked out.
- bb6bb71: ISSUE-284: Editing or archiving an access role that another operator archived a moment earlier now answers 404 and records nothing, instead of reporting success and writing a second audit entry.
- 69edbbd: ISSUE-292: Publishing a notification draft that another operator moved to a different key, channel or locale a moment earlier now answers 409 and changes nothing. Before, it retired the live version of the original wording and published the draft under the new key, which left the original key with nothing to send.

## 0.2.6

### Patch Changes

- 1f118bf: ISSUE-267: Record emergency access as used only when it lets a super-admin act. Loading the workspace's domain list and `GET /access-control/me` no longer write an `access.break-glass.used` audit row for every team and permission emergency access would allow, so the audit trail shows real use.
- c2c86fe: ISSUE-268: Keep message text out of core's log when a channel has no provider outside production. The log line now names the channel, destination and message id only, so a temporary password sent by SMS or email no longer lands in the development log; the admin screen that issues it still shows it. The admin Notifications overview's console-mode banner now says the log notes each message without its text.
- 1b8a8bf: ISSUE-269: Start core when `NOTIFICATION_BATCH_SIZE`, `NOTIFICATION_MAX_ATTEMPTS`, `NOTIFICATION_POLL_MS` or `NOTIFICATION_WEBHOOK_URL` is set but empty. An empty value now means "use the default", as it already did for the settings core reads through `optional()`, instead of failing startup with "must be a positive integer" or "must be a valid URL".
- 8434f74: ISSUE-271: The admin overview's timeline and a person's linked accounts order by id after the time, so walking their pages never repeats one entry and drops another recorded in the same millisecond.
- dc1f8f6: ISSUE-264: Send a queued notification at once on a database server that is not set to UTC. Core now holds its database session to UTC, so times Postgres stamps (`now()`) agree with the times core writes and reads; before, a server in Asia/Jakarta kept every new message waiting seven hours and showed audit times seven hours off.

## 0.2.5

### Patch Changes

- b6fcb55: ISSUE-260: An identity administrator who did not create a subsidiary can now add people to its teams and remove them. The admin app writes team rosters through new audited core routes, `POST` and `DELETE /api/auth-management/subsidiaries/:organizationId/teams/:teamId/members`, instead of Better Auth's `add-team-member`, which only a member of that subsidiary could use.
- 8a67dd9: ISSUE-163: Issuing an account with its role in `data.role` is now held to the same checks as a role given beside it: only a super administrator, signed in within the last 15 minutes, can issue a privileged account either way.
- 1aef555: ISSUE-228: `/admin/create-user` now refuses `data` fields apps/admin never sets, such as `twoFactorEnabled` or `emailVerified`, with `USER_FIELD_NOT_EDITABLE`, as `/admin/update-user` already did. An account issued with `twoFactorEnabled` set and no factor could not finish a password sign-in.
- 8d182b3: ISSUE-214: The group directory and the admin overview order people, subsidiaries, teams and positions by id after the name or title, so walking past the first 100 never repeats one person or position and drops another that shares their name.
- 1809cc4: ISSUE-251: Ending emergency access that has already expired now answers 404 instead of stamping a new end time on it, which falsified when the access ended and voided the review already recorded for it.
- d9b8b99: ISSUE-252: Removing someone from a team or subsidiary, or banning them, no longer stamps an end time on emergency access that had already expired, which falsified when it ended and voided the review already recorded for it.
- e549167: ISSUE-256: `PATCH /access-control/assignments/:id` now refuses an assignment that has already expired, with 400, instead of moving its expiry and silently bringing the access back with no record of the gap. Grant the role again to restore access.
- da4e54f: ISSUE-207: Changing a business-access assignment's expiry after someone else has revoked it now answers 404 "Assignment not found." instead of 200 with no data, and no longer writes an "expiry updated" event to the audit trail for a change that never happened.
- 543e192: ISSUE-165: The hourly HR pass now fails when Frappe returns no employee list (a 404, or an answer with no data) instead of reading it as nobody working there.
- 73aafbc: ISSUE-259: A jsonb value read back as a string that looks like a JSON number, boolean, null or quoted string now stays a string instead of changing type.
- 44f34d9: ISSUE-226: Removed a code comment in the jsonb column type that pointed at a migration the squash deleted. No behaviour changes.
- 1d91f14: ISSUE-261: The back office now calls someone who belongs to no team "No team" ("Not on any team") instead of "No subsidiary", which was wrong for people already in a subsidiary. The attention kind core reports is renamed from `no-subsidiary` to `no-team` to match.
- fb1c527: ISSUE-221: The notification log and the suppression list order rows by id after the requested sort, so paging through messages that share a status, channel or send time never lists one twice and skips another.
- 6f080cb: ISSUE-170: Send a notification value that reads like a placeholder exactly as written. A display name of `{{password}}` used to go out as the temporary password in the onboarding and password-reset emails, because the send step took it for the password's slot. On any other message the same text stopped delivery: every attempt failed until the message gave up. Such a value is now kept out of the message log the same way a secret is, so the log shows `{{name}}` where it stood. Two values that only form a placeholder side by side are refused when the message is queued.
- 6be0e20: ISSUE-208: Core now refuses to start when `NOTIFICATION_POLL_MS` is above 2147483647. A longer timer was clamped to 1 ms, so the dispatcher polled the queue in a tight loop instead of rarely.
- 17398d3: ISSUE-167: Answer two more unique-index collisions with a 409 instead of a 500: publishing a notification draft while another version of the same wording is being published, and creating a subsidiary whose slug is taken (whether by an earlier subsidiary or by one created at the same moment).
- 1af0e54: ISSUE-237: A Resend webhook whose event type names an Object.prototype member, such as toString, is now ignored instead of answering 500 and being retried forever.
- 439b4a9: ISSUE-171: Count only a role's unrevoked, unexpired assignments in the access policy, so a role whose assignments were all revoked or have expired can be archived from the Roles page again, and editing it no longer claims to update assignments that are gone.
- 86d1d21: ISSUE-223: Deleting a subsidiary position whose subsidiary id is `group` now answers 404 instead of deleting that person's group-level position.
- 295a678: ISSUE-215: A subsidiary takes members past 100. Better Auth caps an organization at 100 members by default, so adding the 101st person to a subsidiary was refused with "Organization membership limit reached".
- 6f14b8e: ISSUE-255: A suppressed email address now blocks every spelling of it: a bounce or complaint recorded for Ana@company.example also stops sends to ana@company.example.
- 2bb6d2e: ISSUE-169: Answer a team created under a subsidiary that does not exist with a 404 instead of a 500. Send SMS through a Twilio messaging service when `TWILIO_FROM` holds its SID (`MG…`): Twilio refused every such message, because the SID went out as the `From` number.
- 75f76e8: ISSUE-204: Corrected the Team entity's doc comment: a team's bound domain, not its name, admits people to a working domain. No behaviour changes.
- 3d85e21: ISSUE-157: Answer two unique-index collisions properly instead of with a 500: an edited notification draft whose new key, channel or language already has that version number is refused with a 409, and two identical business-access grants sent at once both get the one assignment that was created (or a 409 if it is already gone).
- bcb0944: ISSUE-175: Refuse an account edit that sets the personal email to the new work email it sets in the same request, as issuing an account already does, and stop the admin dashboard filtering every attention issue once per person.
- 4f72f7b: ISSUE-262: Issuing or editing an account with a field admins may not set now says "Only the name, email, personal email and role can be set.", which reads right for issuing as well as editing.
- 03af3e7: ISSUE-258: A failed WhatsApp delivery now suppresses the number only when Meta's error says it cannot receive WhatsApp (131026 or 131021) or the recipient opted out (131050). A rate limit, the 24-hour window, Meta declining one message or a generic error bounces that message without blocking every later one to a working number.
- 11bb19c: ISSUE-164: A WhatsApp opt-out or failure reported by Meta now suppresses the number in the same `+`-prefixed (E.164) form sends use, so later WhatsApp messages to that number are refused. Before, Meta's bare WhatsApp ID was stored, and no send ever matched it.

## 0.2.4

### Patch Changes

- 02f5384: A super administrator who is the only active one can now remove, or take the role from, a super administrator who is already suspended. Core used to refuse that as "the last active super administrator", though the suspended account was not active.
- 03915e6: ISSUE-151: The first day of the notification overview's 14-day chart counts every message sent that day. It used to count only those sent after the current time of day, so the first bar read too low.
- 8378f9e: ISSUE-152: Updated dependencies: Better Auth 1.7.27, NestJS 12.6, TanStack Query 5.108 and Start 1.169.7, Vite 8.3.8, Recharts 3.11 and the Monaco editor 0.58, among others. No behaviour changes are intended.
- 45108eb: ISSUE-149: A `%`, `_` or `\` typed into a notification or suppression search matches only itself instead of acting as a wildcard or escape. A `?page=` too large to be an exact integer falls back to page 1 instead of failing with a server error. A template naming `{{constructor}}` or `{{toString}}` without supplying it is refused like any other missing variable, instead of being sent with JavaScript source pasted in.
- 7ad2036: ISSUE-150: Suspending, demoting or deleting a super administrator through Better Auth's admin routes no longer fails with "the last active super administrator" while another super administrator who was never suspended (no recorded suspension state) is still active. A role that only contains the words super-admin, such as `super-administrator`, no longer counts as one, so demoting the last real super administrator is refused with that message instead of failing with a server error.
- 08bf39e: ISSUE-153: Notifications: publishing a template now refuses anything but a draft, so a stale list can no longer put a retired version back live and a draft discarded while it is being published no longer leaves the wording with no live version, and `GET /api/notifications/templates` applies the `sort` it accepts.

## 0.2.3

### Patch Changes

- aa4df4e: ISSUE-135: The HR sync can read a Frappe site behind Pangolin: set `FRAPPE_ACCESS_TOKEN` to a Pangolin share-link token (`<id>.<token>`) and core sends it with every Frappe request.

## 0.2.2

### Patch Changes

- 9474582: ISSUE-137: authenticator apps and passkey managers list accounts under `AUTH_APP_NAME` (default "Tagaroa"), so dev can show up as "Tagaroa Dev" instead of looking like prod.

## 0.2.1

### Patch Changes

- e1bc6b8: ISSUE-131: The core-service image no longer ships TypeScript's native `tsc` (a peer dependency core never loads), which clears the `golang.org/x/text` finding. The remaining glibc findings have no fix in any `oven/bun` base and are explained in `docs/ops/core-image-findings.md`.
- 26cef4e: ISSUE-130: Signing out of NetBird no longer stops on Better Auth's bare "Confirm logout" page, whose Confirm always failed in production. When core can't tie the sign-out to this browser's session, it sends the person to a sign-out page in the door instead, with the app and its registered return address sealed in the link; the door signs them out and takes them back to the app.
- 27383c5: ISSUE-128: Remove code nothing used (an unused email theme file and two unused admin exports), found by knip. No change in behaviour.
- 4b99d1c: ISSUE-129: Signing out of NetBird no longer stops at "The client is not allowed to initiate logout". OAuth clients are registered with end session enabled, and `scripts/oauth-client.ts ... --logout <uri>` registers where the app may send people after they sign out (NetBird: `https://vpn.tagaroa.cc/oauth2/logout/callback`).

## 0.2.0

### Minor Changes

- d152c6c: ISSUE-126: Tagaroa is an OIDC provider, so NetBird (and later other first-party apps) can sign people in with their Tagaroa account. The issuer is `<BETTER_AUTH_URL>/api/auth`; ID tokens are RS256 and carry email and name. Someone still on a temporary password, or a privileged role without MFA, is held at the sign-in page until they finish onboarding. Clients are registered by an operator with `scripts/oauth-client.ts`, never over HTTP. Production needs the new `SIGN_IN_URL` (the door).

## 0.1.1

### Patch Changes

- 16f1af6: Core's image runs on Bun's distroless base instead of Debian slim, leaving no shell or OS packages to patch.

## 0.1.0

### Minor Changes

- f96cc63: ISSUE-101: Identity roles, permissions and refusal codes now come from one shared policy, so every app shows and enforces the same rules.

  - A temporary password is refused with `MUST_CHANGE_PASSWORD` (or `TEMPORARY_PASSWORD_EXPIRED`) on every route, including `/api/auth`, which used to say `PASSWORD_CHANGE_REQUIRED`.
  - Passwords must be at least 12 characters in every environment.
  - Confirming a privileged access review answers `{ data: { reviewed: true } }`.
  - Old admin addresses such as `/overview`, `/roles`, `/security` and `notifications?tab=` no longer redirect; links point at the admin home.
  - Admin asks you to sign in again whenever a change needs a recent sign-in, shows role names instead of role ids, and counts passkey sign-ins on the activity page.
  - The sign-in app now loads the shared shell styles.
  - The Frappe webhook refuses requests when its signing secret is empty.

### Patch Changes

- ce7e691: ISSUE-107: Core's own routes are rate-limited per client: 600 requests a minute, and 120 for the HR and message-provider webhooks. Past that a client gets a 429 with "Too many requests. Wait a minute and try again." Better Auth's routes keep their own limits, and health checks have none.

  A provider retrying a delivery receipt no longer changes anything. A message keeps the time its outcome first arrived, and a retried bounce no longer blocks an address an admin has cleared.

- a2a604b: ISSUE-118: Core refuses a request body over 10 MB with 413, and a sign-in request that does not declare its length with 411. The web proxy that enforced the limit before no longer sits in front of core.
- a5e4fbb: ISSUE-19: Access-control requests are now checked against a schema. A body that is not a JSON object returns 400 "Request body must be a JSON object." with field `details`; before, it was read as empty, so `PATCH /access-control/assignments/:id` with no body silently cleared the expiry. Valid requests behave as before.
- f2da030: ISSUE-26: `PUT /api/directory/positions/...` now validates its body with Zod. A failure is a 400 with `message` plus `details: [{ field, message }]`. A non-string `managerUserId` is now rejected instead of clearing the manager. A blank title for a person who does not exist returns 400 instead of 404.
- 871ceb3: ISSUE-27: Notification template create and edit validate their bodies with Zod. A malformed request is a 400 that lists each field's error under `details`, and a non-list `variables` or `secrets`, or a non-text `subject`, is now refused instead of ignored.
- a9d2920: ISSUE-61: Session listings no longer return session tokens, and only a signed bearer token is accepted. Only a super administrator can list or revoke a privileged account's sessions. Revoking a single session now goes through core by session id and is recorded in the audit trail.
- 1752e64: ISSUE-62: Account notification templates always mask the temporary password in the message log, even when an edited template no longer marks it secret.
- 025859f: ISSUE-63: An impersonated session can no longer record access reviews, change access-control roles, grants or break-glass, or write through Better Auth's admin and organization endpoints. Operators must use their own MFA-protected account; reads and stopping impersonation still work.
- cc4c01a: ISSUE-65: The audit trail now records notification template changes, lifted suppressions, single-session revocation, the end of impersonation, and subsidiary and team edits. Direct organization writes that bypassed the trail (invitations, member roles, team creation) are refused.
- c8b46cd: ISSUE-69: Update the editor sanitizer and HTTP parsers to address dependency security advisories.
- 4651a5d: ISSUE-82: Adding someone who is already a member of a subsidiary now answers 409, including when two requests race, and the database allows one membership per person per subsidiary.
- c88e6ec: ISSUE-83: Creating or renaming a role to a name that differs only by case now answers 409 instead of 500.
- d95cf31: ISSUE-84: Offboarding two super administrators at the same time can no longer leave none active.
- 0334a92: ISSUE-93: Remove the vulnerable deepmerge dependency from email rendering by updating React Email Render to 2.2.0, including the copy pinned by React Email Components.
- 6a2a07f: Refuse provider webhooks when their signing secret is empty or a bare `whsec_`, which previously let anyone forge a Resend, Twilio or WhatsApp receipt (and raise a suppression on any address); read settings only from the validated environment; and let a notification or HR pass already under way finish before shutdown closes the database pool, so a deploy no longer sends a message twice.
- c1ad4d4: Close account-security gaps found in review:

  - A refused password reissue no longer emails the person a "password reset" carrying the caller's text.
  - `/admin/update-user` changes only name, email, personal email and role; second-factor and temporary-password state are refused.
  - Bearer-authenticated admin and subsidiary requests now get the same policy as cookie sessions.
  - An expired temporary password is refused at sign-in and at password change, with or without a second factor, and leaves no session behind.
  - The database keeps one active super administrator when two are suspended, demoted or deleted at once.
  - An impersonated session can no longer write through any core route outside `/api/auth`.
  - Reissuing a password ends every session the person holds, on the server.
  - Impersonating someone no longer signs them out of one of their own devices.
  - A display name containing `{{word}}` no longer makes that person's email unsendable.

- 72ca3b5: ISSUE-51: People can change their own display name in Account settings. Email, role and the personal address stay admin-managed: the self-service update now refuses every other field, and each change is recorded in the identity activity trail.
- 6a2a07f: Validate request bodies and queries with Nest's built-in Standard Schema pipe instead of a hand-written one. Error responses are unchanged; `__proto__`, `prototype` and `constructor` keys are now stripped from a request before it is parsed.
- 699b33c: ISSUE-25: Auth-management requests (factor recovery request and approval, offboarding, and creating subsidiaries, teams and members) now validate their bodies with Zod. Valid requests are unchanged; an invalid body returns the standard 400 with `message` and `details: [{ field, message }]`.
- 6bc028d: ISSUE-50: The Frappe HR and notification (Resend, Twilio, Meta) webhooks now validate their payloads with Zod after the signature check. Valid and ignored events are unchanged; a signed payload missing or mistyping a field the receipt parsers read returns the standard 400 with `message` and `details`. Unsigned or altered bodies are still a 401, before any parsing.
