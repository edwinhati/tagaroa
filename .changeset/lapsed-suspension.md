---
"@apps/admin": patch
"@apps/auth": patch
"@apps/workspace": patch
"@domains/engineering": patch
"@servers/core": patch
---

ISSUE-310: A timed suspension that has run out no longer counts as a suspension: the person can be offboarded, by HR or by hand, recover their factors and be reviewed. Suspending them again revokes the access granted since. The theme switch works when the browser blocks storage.
