---
"@servers/core": patch
---

Suspending, demoting or deleting a super administrator through Better Auth's admin routes no longer fails with "the last active super administrator" while another super administrator who was never suspended (no recorded suspension state) is still active.
