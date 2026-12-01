---
"@servers/core": patch
---

ISSUE-256: `PATCH /access-control/assignments/:id` now refuses an assignment that has already expired, with 400, instead of moving its expiry and silently bringing the access back with no record of the gap. Grant the role again to restore access.
