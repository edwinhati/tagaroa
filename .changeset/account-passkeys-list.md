---
"@apps/workspace": patch
"@apps/admin": patch
"@apps/auth": patch
"@domains/engineering": patch
---

ISSUE-393: Account settings, Security: a screen reader now hears the saved passkeys as one list (each
item sat outside its list before). When the passkeys cannot be read, the section says so with
Try again, or Sign in again when the sign-in is too old, as Profile and Sessions already do,
instead of a bare error line with no way to read them again.
