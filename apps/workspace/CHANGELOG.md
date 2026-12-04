# @apps/workspace

## 0.1.8

### Patch Changes

- 1975402: ISSUE-334: Core records how each Frappe HR pass went, lists Frappe's companies, and lets a super-admin choose which company a subsidiary syncs from. The choice is audited and starts a pass at once.
- 684c728: ISSUE-337: Corrected the HR link request's doc comment, which named `PUT /hr/companies` instead of `PUT /hr/links`. No behaviour changes.
- d3d595c: ISSUE-336: Core answers the Frappe HR record a person's account is linked to, read from Frappe at that moment, with work fields only.
- b0c44d8: ISSUE-342: The image's Caddy build step no longer keeps Go's caches, so the build cache every app build pulls is the binary's size, not 600 MB.

## 0.1.7

### Patch Changes

- 8a930c7: ISSUE-324: A date outside the years 1 to 9999, in an assignment's expiry or a template edit, is refused as invalid instead of failing with a server error.

## 0.1.6

### Patch Changes

- 4fa2307: ISSUE-319: Arrow keys move the keyboard focus between days in the shared calendar. No screen uses it yet.
- ea9df6e: ISSUE-317: A script or style that is briefly missing during a release or rollback no longer stays broken in a browser that asked for it.

## 0.1.5

### Patch Changes

- dc8e2c5: ISSUE-314: With no connection, saving a display name or removing a passkey now fails at once and says so. Before, it waited without a word and could not be canceled.
- 3211a5d: ISSUE-310: A timed suspension that has run out no longer counts as a suspension: the person can be offboarded, by HR or by hand, recover their factors and be reviewed. Suspending them again revokes the access granted since. The theme switch works when the browser blocks storage.
- 6b27ed8: ISSUE-309: Subsidiaries lets a super-admin choose NetBird groups for a subsidiary and for each unit, shows when NetBird last synced, and warns when the sync is failing or has stalled. A person's Access tab shows which NetBird groups reach them and why. Until core has its NetBird settings, unit rows stay hidden and the rest says the sync is off.
- 7e30f7a: ISSUE-309: The NetBird sync links every NetBird user with a person's verified email to their account, not only when exactly one has it. NetBird keeps a separate user for each way someone signs in (a NetBird password, or their Tagaroa account), so people with both were never linked; now a suspension blocks all of them. Core's read of a person's network access lists all their linked NetBird users, and each audited NetBird change names the NetBird user it changed.
- 9b43cc1: ISSUE-309: NetBird groups can be assigned to a subsidiary or unit, and core keeps every linked person's NetBird groups and block in step with their memberships, suspension and deletion (ADR 0006). Off until `NETBIRD_URL` and `NETBIRD_API_TOKEN` are set. The activity log names the new events; the other apps only rebuild with the shared contracts.
- b3d9c26: ISSUE-311: Adding a passkey with no connection now says so, instead of showing the browser's own error text.
- e7fdf57: ISSUE-307: Account settings shows two-factor as set up as soon as the code is verified. Before, closing the recovery codes unsaved left "Set up", which was then refused until the page was reloaded. A sign-out that fails now says so and offers it again, instead of going back to the app as if nothing had been asked.

## 0.1.4

### Patch Changes

- abc2625: ISSUE-302: "Return to your account" now works even when that person still has a temporary password or no second factor, and its notice also shows in the back office and on the sign-in page.
- 413a1da: ISSUE-301: Account settings offers to sign in again when the sign-in is more than 15 minutes old. Before, the Sessions tab and adding a passkey answered "Session is not fresh" with no way past it.

## 0.1.3

### Patch Changes

- b6fcb55: ISSUE-260: An identity administrator who did not create a subsidiary can now add people to its teams and remove them. The admin app writes team rosters through new audited core routes, `POST` and `DELETE /api/auth-management/subsidiaries/:organizationId/teams/:teamId/members`, instead of Better Auth's `add-team-member`, which only a member of that subsidiary could use.
- 5e0060b: ISSUE-212: A table exported to CSV keeps a cell that starts like a formula (`=`, `+`, `-`, `@`, their full-width forms, or a tab or line break) as text, whatever type the value has, so a spreadsheet no longer runs a value like a display name as a formula. Plain numbers are left as they are.
- bf4cdb9: ISSUE-191: An inline script that carries a `data-src` attribute is now hashed into the web Content-Security-Policy, so the browser runs it instead of blocking it.
- 1d91f14: ISSUE-261: The back office now calls someone who belongs to no team "No team" ("Not on any team") instead of "No subsidiary", which was wrong for people already in a subsidiary. The attention kind core reports is renamed from `no-subsidiary` to `no-team` to match.
- 03073e6: ISSUE-253: Two-factor setup no longer shows a manual key for a counter-based (`otpauth://hotp/`) link, whose codes would never match the time-based check at sign-in.
- 13ff83e: ISSUE-217: Account settings' session list now says it could not load when the current session cannot be read. Before, it showed every session as another device, offering "End" on the one in use, which signed the person out.
- 4813948: ISSUE-166: Sessions from Edge on Android and iOS now read "Edge on Android" and "Edge on iPhone" rather than Chrome or Safari. "Return to your account" now says it can't reach the sign-in service when the request gets no answer, and lets you try again, instead of staying on "Returning…".
- bcd211e: ISSUE-189: The theme provider now stops listening for the system colour-scheme change once nothing subscribes to it, instead of leaving one listener behind each time.

## 0.1.2

### Patch Changes

- 8378f9e: ISSUE-152: Updated dependencies: Better Auth 1.7.27, NestJS 12.6, TanStack Query 5.108 and Start 1.169.7, Vite 8.3.8, Recharts 3.11 and the Monaco editor 0.58, among others. No behaviour changes are intended.

## 0.1.1

### Patch Changes

- e6965c9: ISSUE-125: Rebuilt with the shared authenticator setup, which can now start from a password the page already has. Setup in Account settings still asks for it, as before.

## 0.1.0

### Minor Changes

- ISSUE-120: First release.

### Patch Changes

- 4797b80: Make resting input borders easier to see in dark mode (3.3:1 against the page and cards, up from 2.5:1), and set text on cards, popovers and secondary buttons in the same ink as primary actions.
- f96cc63: ISSUE-101: Identity roles, permissions and refusal codes now come from one shared policy, so every app shows and enforces the same rules.

  - A temporary password is refused with `MUST_CHANGE_PASSWORD` (or `TEMPORARY_PASSWORD_EXPIRED`) on every route, including `/api/auth`, which used to say `PASSWORD_CHANGE_REQUIRED`.
  - Passwords must be at least 12 characters in every environment.
  - Confirming a privileged access review answers `{ data: { reviewed: true } }`.
  - Old admin addresses such as `/overview`, `/roles`, `/security` and `notifications?tab=` no longer redirect; links point at the admin home.
  - Admin asks you to sign in again whenever a change needs a recent sign-in, shows role names instead of role ids, and counts passkey sign-ins on the activity page.
  - The sign-in app now loads the shared shell styles.
  - The Frappe webhook refuses requests when its signing secret is empty.

- e542d48: ISSUE-103: Every app now builds and routes through `@repo/shell` (`@repo/shell/vite`, `@repo/shell/router`), and admin's paged tables share one URL state.

  - Admin's people list, delivery log and suppressions list read and write their filters the same way. The search box no longer drops a trailing space or resets while you type, keeps up with Back and Clear, and a stale or hand-edited link (an unknown sort, filter or page) opens the page instead of an error.
  - Changing the page size keeps the rows you were looking at in view on the people list too.
  - The suppression list offers every reason as a filter, not only those already present.
  - The people row menu says "Revoke all sessions" and the person page's menu says "Impersonate", matching each other.
  - Every app cancels its in-flight reads when the page is left, as the back office already did.

- a2a604b: ISSUE-118: Each app ships as its own image, on its own version. Deployed, an app works out its addresses from the host it is served from (`auth.`, `app.` and `admin.<base>`, the API at `<base>`), so the same image runs in every environment. Locally, the `VITE_` values still apply.
- cd24153: ISSUE-121: Each app is served by Caddy rebuilt with patched dependencies on an empty base image, which removes its critical and fixable high vulnerabilities.
- 6ae30de: ISSUE-51: Keep profile name editing locked while a save is pending, including after reopening Account settings, so a late request cannot overwrite a newer name.
- 6b24e69: ISSUE-54: Use valid loading markup for person sessions and announce table loading with an accessible status role.
- 919a4d2: ISSUE-59: A People row's action menu stays open on the right account while the search narrows the list, and a slow first load no longer re-renders the signed-in shell after a hydration mismatch.
- 12e9dff: ISSUE-90: Redesign the authenticator setup and recovery-code screens with a larger QR code, full-width actions, a copyable setup key and a two-column recovery-code list.
- 72ca3b5: ISSUE-51: People can change their own display name in Account settings. Email, role and the personal address stay admin-managed: the self-service update now refuses every other field, and each change is recorded in the identity activity trail.
- e542d48: Leaving a page while it is still checking your session no longer sends you to the sign-in page instead of where you were going (seen in Firefox).

  - When the sign-in service can't be reached, apps now show "This page didn't load" with a Try again button, instead of sending you to the sign-in page. Only a real "you're signed out" goes to sign-in.
  - Passkey and session errors in account settings show a readable sentence instead of the browser's raw network error.
  - Offboarding sends only the reason it asks for.
