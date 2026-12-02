# @apps/auth

## 0.2.4

### Patch Changes

- abc2625: ISSUE-302: "Return to your account" now works even when that person still has a temporary password or no second factor, and its notice also shows in the back office and on the sign-in page.
- 413a1da: ISSUE-301: Account settings offers to sign in again when the sign-in is more than 15 minutes old. Before, the Sessions tab and adding a passkey answered "Session is not fresh" with no way past it.

## 0.2.3

### Patch Changes

- b6fcb55: ISSUE-260: An identity administrator who did not create a subsidiary can now add people to its teams and remove them. The admin app writes team rosters through new audited core routes, `POST` and `DELETE /api/auth-management/subsidiaries/:organizationId/teams/:teamId/members`, instead of Better Auth's `add-team-member`, which only a member of that subsidiary could use.
- 5e0060b: ISSUE-212: A table exported to CSV keeps a cell that starts like a formula (`=`, `+`, `-`, `@`, their full-width forms, or a tab or line break) as text, whatever type the value has, so a spreadsheet no longer runs a value like a display name as a formula. Plain numbers are left as they are.
- 508f092: ISSUE-239: The choose-password step now says a new password longer than 256 characters is too long before submitting it, instead of leaving the server to refuse it.
- bf4cdb9: ISSUE-191: An inline script that carries a `data-src` attribute is now hashed into the web Content-Security-Policy, so the browser runs it instead of blocking it.
- 1d91f14: ISSUE-261: The back office now calls someone who belongs to no team "No team" ("Not on any team") instead of "No subsidiary", which was wrong for people already in a subsidiary. The attention kind core reports is renamed from `no-subsidiary` to `no-team` to match.
- c15366e: ISSUE-196: The sign-in door no longer follows a `?redirect=` with an opaque origin (`javascript:`, `data:`) when an entry in `VITE_TRUSTED_REDIRECT_ORIGINS` has no scheme, such as `localhost:3002`. Such an entry now trusts nothing, where before it trusted every opaque origin. It also follows only `http:` and `https:` redirects, so a `blob:` URL is refused even when it names a trusted origin.
- 03073e6: ISSUE-253: Two-factor setup no longer shows a manual key for a counter-based (`otpauth://hotp/`) link, whose codes would never match the time-based check at sign-in.
- 4813948: ISSUE-166: Sessions from Edge on Android and iOS now read "Edge on Android" and "Edge on iPhone" rather than Chrome or Safari. "Return to your account" now says it can't reach the sign-in service when the request gets no answer, and lets you try again, instead of staying on "Returning…".
- 074807a: ISSUE-209: After signing out on the door's sign-out page, "Sign in again" opens the sign-in form. Before, the page still held the session it had read, so the link sent the signed-out person to the workspace (which bounced them back) or to a password or authenticator step they could no longer complete.
- bcd211e: ISSUE-189: The theme provider now stops listening for the system colour-scheme change once nothing subscribes to it, instead of leaving one listener behind each time.

## 0.2.2

### Patch Changes

- 8378f9e: ISSUE-152: Updated dependencies: Better Auth 1.7.27, NestJS 12.6, TanStack Query 5.108 and Start 1.169.7, Vite 8.3.8, Recharts 3.11 and the Monaco editor 0.58, among others. No behaviour changes are intended.

## 0.2.1

### Patch Changes

- 26cef4e: ISSUE-130: Signing out of NetBird no longer stops on Better Auth's bare "Confirm logout" page, whose Confirm always failed in production. When core can't tie the sign-out to this browser's session, it sends the person to a sign-out page in the door instead, with the app and its registered return address sealed in the link; the door signs them out and takes them back to the app.
- 76cad70: ISSUE-133: Give all authentication steps a consistent, aligned credential panel and separate passkey sign-in from password submission, preserving Tagaroa styling and authentication flows.

## 0.2.0

### Minor Changes

- d152c6c: ISSUE-126: When NetBird sends someone to sign in, the sign-in page takes them back to it once they are signed in, after any password change or authenticator setup they still owe. Choosing a new password no longer signs you straight back out.

### Patch Changes

- e6965c9: ISSUE-125: Setting up an authenticator right after signing in or choosing a new password no longer asks for that password again; setup goes straight to the QR code.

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
- 6b24e69: ISSUE-54: Use valid loading markup for person sessions and announce table loading with an accessible status role.
- a9d2920: ISSUE-61: Session listings no longer return session tokens, and only a signed bearer token is accepted. Only a super administrator can list or revoke a privileged account's sessions. Revoking a single session now goes through core by session id and is recorded in the audit trail.
- 12e9dff: ISSUE-90: Redesign the authenticator setup and recovery-code screens with a larger QR code, full-width actions, a copyable setup key and a two-column recovery-code list.
- e542d48: Leaving a page while it is still checking your session no longer sends you to the sign-in page instead of where you were going (seen in Firefox).

  - When the sign-in service can't be reached, apps now show "This page didn't load" with a Try again button, instead of sending you to the sign-in page. Only a real "you're signed out" goes to sign-in.
  - Passkey and session errors in account settings show a readable sentence instead of the browser's raw network error.
  - Offboarding sends only the reason it asks for.
