---
"@apps/auth": patch
---

ISSUE-209: After signing out on the door's sign-out page, "Sign in again" opens the sign-in form. Before, the page still held the session it had read, so the link sent the signed-out person to the workspace (which bounced them back) or to a password or authenticator step they could no longer complete.
