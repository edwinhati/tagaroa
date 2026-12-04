# @apps/admin

## 0.2.3

### Patch Changes

- 5425323: ISSUE-347: The identity role, business access, emergency access and new subsidiary dialogs stay open until their save finishes, and a template's publish and discard wait for the other to finish. A save that finished late no longer closed, or cleared, the dialog opened after it.
- 1975402: ISSUE-334: Subsidiaries shows when Frappe HR last synced or why it failed, and a super-admin picks the subsidiary's Frappe HR company there, after confirming.
- 684c728: ISSUE-337: Corrected the HR link request's doc comment, which named `PUT /hr/companies` instead of `PUT /hr/links`. No behaviour changes.
- d3d595c: ISSUE-336: A person's Access tab shows their Frappe HR record: its id, status, company and department, when they are leaving, and a link to open it in Frappe HR.
- 2a294de: ISSUE-345: Corrected the HR record panel's doc comment, which called the personal-email lookup an audited read; it writes no audit entry. No behaviour changes.
- 62d73db: ISSUE-338: The position dialog says when Frappe HR sets a person's position in that subsidiary, so an edit there will be replaced.
- 6025f9d: ISSUE-339: Subsidiaries has a "Sync now" button for super-admins beside the Frappe HR status.
- 042da49: ISSUE-330: Keep a recovery's temporary password on screen when Escape is pressed right after approving, and stop an account, suspension, position or role save that finishes late from closing the dialog opened after it.
- 5586d73: ISSUE-332: NetBird's logo marks the Network access headings on Subsidiaries and on a person's Access tab.
- 1206542: ISSUE-348: "New team" stays disabled while a team is still being created. A create that finished after its dialog was closed no longer closed, or cleared, the team dialog opened after it.
- 50d4bc2: ISSUE-328: A newly issued password stays on screen on People and on a person's page until you close it. The page behind it is not read again in the meantime.
- b0c44d8: ISSUE-342: The image's Caddy build step no longer keeps Go's caches, so the build cache every app build pulls is the binary's size, not 600 MB.

## 0.2.2

### Patch Changes

- b4a7f61: ISSUE-326: In the delivery log, a message the provider has accepted shows "Delivered: not yet" while it waits for its receipt, instead of "Sent: time not recorded".
- 8a930c7: ISSUE-324: A date outside the years 1 to 9999, in an assignment's expiry or a template edit, is refused as invalid instead of failing with a server error.
- 8d184b2: ISSUE-323: The People, delivery and suppression lists go back to their last page when the one shown no longer exists, instead of saying there is nothing.
- 8a930c7: ISSUE-324: On Reviews, approving a factor recovery keeps the temporary password on screen when the page around it then fails to load.

## 0.2.1

### Patch Changes

- 4fa2307: ISSUE-319: Arrow keys move the keyboard focus between days in the shared calendar. No screen uses it yet.
- ea9df6e: ISSUE-317: A script or style that is briefly missing during a release or rollback no longer stays broken in a browser that asked for it.
- ea9df6e: ISSUE-317: Resetting a password still shows the new password when the person's personal address cannot be read, and the activity filter finds an event by the action it shows.
- b6b033f: ISSUE-322: The notifications volume chart names "Today" on a narrow screen, and its first two labels no longer overlap there.

## 0.2.0

### Minor Changes

- 6b27ed8: ISSUE-309: Subsidiaries lets a super-admin choose NetBird groups for a subsidiary and for each unit, shows when NetBird last synced, and warns when the sync is failing or has stalled. A person's Access tab shows which NetBird groups reach them and why. Until core has its NetBird settings, unit rows stay hidden and the rest says the sync is off.

### Patch Changes

- dc8e2c5: ISSUE-314: With no connection, saving a display name or removing a passkey now fails at once and says so. Before, it waited without a word and could not be canceled.
- e7fdf57: ISSUE-307: Suspending someone or removing them from a team updates the business access shown for them straight away, and so do changes to grants and roles. A person's page lists the access they hold now first. A queued message no longer shows "Queued" twice, and the notifications summary no longer counts failed messages as sent.
- b3d9c26: ISSUE-311: A back office request that gets no answer now says what failed, instead of the browser's own error text. A template can no longer be closed while its draft is being saved: the discarded draft was still stored, and the save then closed the next template opened.
- dc8e2c5: ISSUE-314: With no connection, issuing an account or a new password, requesting or approving factor recovery, offboarding, and recording an access review now fail at once with the reason. Before, the dialog waited without a word and could not be closed. An identity role, emergency access, a grant, a business role, a position, a subsidiary or a team sends what was submitted, not what the form was changed to while it waited. An act on one person's page no longer reaches the person opened next: "Revoke all sessions" or "Delete account" could.
- ca0bda8: ISSUE-304: A password shown once is harder to lose: the dialog cannot be closed while it is being issued, the page behind a reissued password reloads only after the password is closed, and an approved recovery keeps it on screen if the list then fails to load. Reissuing no longer says "No personal email is on file" when the address could not be read. Revoking every session updates the list on the person's page.
- ca0bda8: ISSUE-304: Wording written on Windows keeps its paragraphs in the email, and new text in the template editor no longer uses two characters per line break, which an SMS pays for.
- 3211a5d: ISSUE-310: A timed suspension that has run out no longer counts as a suspension: the person can be offboarded, by HR or by hand, recover their factors and be reviewed. Suspending them again revokes the access granted since. The theme switch works when the browser blocks storage.
- 7e30f7a: ISSUE-309: The NetBird sync links every NetBird user with a person's verified email to their account, not only when exactly one has it. NetBird keeps a separate user for each way someone signs in (a NetBird password, or their Tagaroa account), so people with both were never linked; now a suspension blocks all of them. Core's read of a person's network access lists all their linked NetBird users, and each audited NetBird change names the NetBird user it changed.
- 9b43cc1: ISSUE-309: NetBird groups can be assigned to a subsidiary or unit, and core keeps every linked person's NetBird groups and block in step with their memberships, suspension and deletion (ADR 0006). Off until `NETBIRD_URL` and `NETBIRD_API_TOKEN` are set. The activity log names the new events; the other apps only rebuild with the shared contracts.
- 3ce14bd: ISSUE-313: A team created, or network groups chosen, while the connection is lost now reach the subsidiary they were made for. Before, opening another subsidiary before the connection returned sent them to that one.
- 8436535: ISSUE-305: Recent activity lists a sign-in once. It was listed twice, and changing a password or setting up an authenticator showed as a sign-in.
- 30aaab9: ISSUE-306: Ending all your other sessions is now recorded in recent activity, as ending one already was.
- b3d9c26: ISSUE-311: Adding a passkey with no connection now says so, instead of showing the browser's own error text.
- 135d026: ISSUE-312: A position whose manager has left the subsidiary can be saved again. The form sends the manager it shows, and a position in a subsidiary the person has left shows that subsidiary rather than Group.
- e7fdf57: ISSUE-307: Account settings shows two-factor as set up as soon as the code is verified. Before, closing the recovery codes unsaved left "Set up", which was then refused until the page was reloaded. A sign-out that fails now says so and offers it again, instead of going back to the app as if nothing had been asked.

## 0.1.8

### Patch Changes

- abc2625: ISSUE-302: "Return to your account" now works even when that person still has a temporary password or no second factor, and its notice also shows in the back office and on the sign-in page.
- 413a1da: ISSUE-301: Account settings offers to sign in again when the sign-in is more than 15 minutes old. Before, the Sessions tab and adding a passkey answered "Session is not fresh" with no way past it.
- abc2625: ISSUE-302: The back office no longer shows a read that failed or is still loading as an answer of nothing: team rosters, a person's membership, business access, position and activity, and the People list's teams, attention, last-active times and summary say they could not be read. A filter that matches nobody no longer reads "No accounts yet".

## 0.1.7

### Patch Changes

- d7f57c2: ISSUE-285: A paged table opened with a page number too large for core to honour, such as `?page=1e21`, now starts on page one, as core already did. Before, the table showed that page number over page one's rows, and its Previous button went nowhere.

## 0.1.6

### Patch Changes

- c2c86fe: ISSUE-268: Keep message text out of core's log when a channel has no provider outside production. The log line now names the channel, destination and message id only, so a temporary password sent by SMS or email no longer lands in the development log; the admin screen that issues it still shows it. The admin Notifications overview's console-mode banner now says the log notes each message without its text.
- 6dfd7a5: ISSUE-270: Count SMS parts in the template editor the way carriers bill them. Text with an emoji or another character outside the GSM-7 alphabet now counts as UCS-2 (70 characters alone, 67 per part), and `€`, `{`, `}`, `[`, `]`, `~`, `^`, `|` and `\` count as two characters, so the editor no longer under-reports the parts a message costs.

## 0.1.5

### Patch Changes

- fd1c809: ISSUE-158: Activity now names subsidiary and team creation, subsidiary and team membership changes, and passkeys being added or removed in words, instead of showing the raw event type (for example "user team added").
- b6fcb55: ISSUE-260: An identity administrator who did not create a subsidiary can now add people to its teams and remove them. The admin app writes team rosters through new audited core routes, `POST` and `DELETE /api/auth-management/subsidiaries/:organizationId/teams/:teamId/members`, instead of Better Auth's `add-team-member`, which only a member of that subsidiary could use.
- eb11f82: ISSUE-216: Copying a temporary password in a browser without the Clipboard API now says "Select it", as a refused copy does, instead of the button doing nothing. Copying again within four seconds keeps "Copied" for its own four seconds rather than losing it to the first copy's reset.
- 5e0060b: ISSUE-212: A table exported to CSV keeps a cell that starts like a formula (`=`, `+`, `-`, `@`, their full-width forms, or a tab or line break) as text, whatever type the value has, so a spreadsheet no longer runs a value like a display name as a formula. Plain numbers are left as they are.
- f037302: ISSUE-213: The subsidiary rosters read the whole group page by page in a fixed order, so a group of more than 100 accounts no longer shows one person twice and leaves another out when an account changes between pages.
- bf4cdb9: ISSUE-191: An inline script that carries a `data-src` attribute is now hashed into the web Content-Security-Policy, so the browser runs it instead of blocking it.
- 1d91f14: ISSUE-261: The back office now calls someone who belongs to no team "No team" ("Not on any team") instead of "No subsidiary", which was wrong for people already in a subsidiary. The attention kind core reports is renamed from `no-subsidiary` to `no-team` to match.
- d2aa1eb: ISSUE-162: The delivery chart on the notification overview labels each day with the UTC day core counted it under, so an operator west of UTC no longer sees every bar dated a day early. The wording editor's preview now reads an email's subject as well as its body, so a variable used only in the subject is no longer reported as unused, and an undeclared one there is flagged.
- ceddf8e: ISSUE-254: The notification console shows a status, suppression reason or channel named after a built-in object member, such as `toString` or `constructor`, as plain text instead of rendering a function or crashing the channel cell.
- 03073e6: ISSUE-253: Two-factor setup no longer shows a manual key for a counter-based (`otpauth://hotp/`) link, whose codes would never match the time-based check at sign-in.
- 439b4a9: ISSUE-171: Count only a role's unrevoked, unexpired assignments in the access policy, so a role whose assignments were all revoked or have expired can be archived from the Roles page again, and editing it no longer claims to update assignments that are gone.
- 6987f6a: ISSUE-238: Editing a business role opens with that role's own name, description and permissions. The dialog used to show what the last role dialog held, blank fields on a fresh page, so saving could overwrite the role with someone else's values.
- 4813948: ISSUE-166: Sessions from Edge on Android and iOS now read "Edge on Android" and "Edge on iPhone" rather than Chrome or Safari. "Return to your account" now says it can't reach the sign-in service when the request gets no answer, and lets you try again, instead of staying on "Returning…".
- ab6b600: ISSUE-173: The wording editor counts a long SMS in 153-character parts, as carriers bill it, so a 307-character text reads as three segments instead of two.
- bcd211e: ISSUE-189: The theme provider now stops listening for the system colour-scheme change once nothing subscribes to it, instead of leaving one listener behind each time.

## 0.1.4

### Patch Changes

- 8378f9e: ISSUE-152: Updated dependencies: Better Auth 1.7.27, NestJS 12.6, TanStack Query 5.108 and Start 1.169.7, Vite 8.3.8, Recharts 3.11 and the Monaco editor 0.58, among others. No behaviour changes are intended.

## 0.1.3

### Patch Changes

- 7e65d07: ISSUE-136: Issuing an account with a privileged role from a sign-in older than 15 minutes now goes to "Confirm it’s you" and back, like every other sensitive admin action, instead of leaving "Sign in again before granting privileged access." in the dialog with no way to do it.

## 0.1.2

### Patch Changes

- 27383c5: ISSUE-128: Remove code nothing used (an unused email theme file and two unused admin exports), found by knip. No change in behaviour.

## 0.1.1

### Patch Changes

- e6965c9: ISSUE-125: Rebuilt with the shared authenticator setup, which can now start from a password the page already has. Setup in Account settings still asks for it, as before.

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

- fc6e30d: Redesign three back-office screens to follow the design system:

  - **Work queue:** one list of the people who need attention, oldest first, each with its own action. Repeated recent events collapse into one line with a count.
  - **Person:** a single header line and one warning. Access, sign-in and activity move into tabs, beside a summary that states each sign-in fact once and says "Unavailable" when sessions can't be read.
  - **Notifications overview:** a one-sentence summary and one channels table with its delivery-log links. The volume chart appears only once something has been sent.

- 4797b80: Make resting input borders easier to see in dark mode (3.3:1 against the page and cards, up from 2.5:1), and set text on cards, popovers and secondary buttons in the same ink as primary actions.
- e542d48: ISSUE-103: Every app now builds and routes through `@repo/shell` (`@repo/shell/vite`, `@repo/shell/router`), and admin's paged tables share one URL state.

  - Admin's people list, delivery log and suppressions list read and write their filters the same way. The search box no longer drops a trailing space or resets while you type, keeps up with Back and Clear, and a stale or hand-edited link (an unknown sort, filter or page) opens the page instead of an error.
  - Changing the page size keeps the rows you were looking at in view on the people list too.
  - The suppression list offers every reason as a filter, not only those already present.
  - The people row menu says "Revoke all sessions" and the person page's menu says "Impersonate", matching each other.
  - Every app cancels its in-flight reads when the page is left, as the back office already did.

- a2a604b: ISSUE-118: Each app ships as its own image, on its own version. Deployed, an app works out its addresses from the host it is served from (`auth.`, `app.` and `admin.<base>`, the API at `<base>`), so the same image runs in every environment. Locally, the `VITE_` values still apply.
- cd24153: ISSUE-121: Each app is served by Caddy rebuilt with patched dependencies on an empty base image, which removes its critical and fixable high vulnerabilities.
- 6b24e69: ISSUE-54: Screen readers now announce a notification delivery row on small screens by the text it shows (message key, status, destination, channel and time) instead of a shorter label that left out the status.
- 6b24e69: ISSUE-54: Use valid loading markup for person sessions and announce table loading with an accessible status role.
- 919a4d2: ISSUE-59: A People row's action menu stays open on the right account while the search narrows the list, and a slow first load no longer re-renders the signed-in shell after a hydration mismatch.
- a9d2920: ISSUE-61: Session listings no longer return session tokens, and only a signed bearer token is accepted. Only a super administrator can list or revoke a privileged account's sessions. Revoking a single session now goes through core by session id and is recorded in the audit trail.
- cc4c01a: ISSUE-65: The audit trail now records notification template changes, lifted suppressions, single-session revocation, the end of impersonation, and subsidiary and team edits. Direct organization writes that bypassed the trail (invitations, member roles, team creation) are refused.
- c8b46cd: ISSUE-69: Update the editor sanitizer and HTTP parsers to address dependency security advisories.
- 12e9dff: ISSUE-90: Redesign the authenticator setup and recovery-code screens with a larger QR code, full-width actions, a copyable setup key and a two-column recovery-code list.
- 72ca3b5: ISSUE-51: People can change their own display name in Account settings. Email, role and the personal address stay admin-managed: the self-service update now refuses every other field, and each change is recorded in the identity activity trail.
- e542d48: Leaving a page while it is still checking your session no longer sends you to the sign-in page instead of where you were going (seen in Firefox).

  - When the sign-in service can't be reached, apps now show "This page didn't load" with a Try again button, instead of sending you to the sign-in page. Only a real "you're signed out" goes to sign-in.
  - Passkey and session errors in account settings show a readable sentence instead of the browser's raw network error.
  - Offboarding sends only the reason it asks for.
