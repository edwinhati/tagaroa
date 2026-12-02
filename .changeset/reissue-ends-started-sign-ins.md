---
"@servers/core": patch
---

ISSUE-306: A new password or a suspension now also ends a sign-in still waiting on its second factor. Before, the old password could finish it for ten minutes. A passkey can no longer be added while a temporary password stands, where it would outlive it.
