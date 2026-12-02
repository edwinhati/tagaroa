---
"@servers/core": patch
---

ISSUE-305: A temporary password can no longer be "replaced" by the same password. Only the sign-in page refused it before, so a direct request kept a password other people had seen.
