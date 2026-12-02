---
"@servers/core": patch
---

ISSUE-301: Issuing a new password, or approving a factor recovery, now also ends the person's sign-ins to apps that use Tagaroa (NetBird). Before, an `offline_access` refresh token kept working after their sessions were ended.
