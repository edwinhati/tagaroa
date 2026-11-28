---
"@servers/core": patch
---

ISSUE-163: Issuing an account with its role in `data.role` is now held to the same checks as a role given beside it: only a super administrator, signed in within the last 15 minutes, can issue a privileged account either way.
