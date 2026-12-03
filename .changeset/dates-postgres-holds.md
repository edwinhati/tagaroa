---
"@apps/admin": patch
"@apps/auth": patch
"@apps/workspace": patch
"@domains/engineering": patch
"@servers/core": patch
---

ISSUE-324: A date outside the years 1 to 9999, in an assignment's expiry or a template edit, is refused as invalid instead of failing with a server error.
