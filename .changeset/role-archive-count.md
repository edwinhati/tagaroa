---
"@apps/admin": patch
"@servers/core": patch
---

ISSUE-171: Count only a role's unrevoked, unexpired assignments in the access policy, so a role whose assignments were all revoked or have expired can be archived from the Roles page again, and editing it no longer claims to update assignments that are gone.
