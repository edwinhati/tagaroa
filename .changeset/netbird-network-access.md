---
"@servers/core": minor
"@apps/admin": patch
"@apps/auth": patch
"@apps/workspace": patch
"@domains/engineering": patch
---

ISSUE-309: NetBird groups can be assigned to a subsidiary or unit, and core keeps every linked person's NetBird groups and block in step with their memberships, suspension and deletion (ADR 0006). Off until `NETBIRD_URL` and `NETBIRD_API_TOKEN` are set. The activity log names the new events; the other apps only rebuild with the shared contracts.
