---
"@servers/core": patch
---

ISSUE-350: `/admin/create-user` now refuses a request without a temporary password (`PASSWORD_REQUIRED`). Better Auth accepted one and issued an account with no credential: nobody could sign in to it, it was still flagged to change a password it never had, and the admin was told no personal address had been given.
