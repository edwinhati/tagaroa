---
"@servers/core": patch
---

ISSUE-150: Suspending, demoting or deleting a super administrator through Better Auth's admin routes no longer fails with "the last active super administrator" while another super administrator who was never suspended (no recorded suspension state) is still active. A role that only contains the words super-admin, such as `super-administrator`, no longer counts as one, so demoting the last real super administrator is refused with that message instead of failing with a server error.
