---
"@servers/core": patch
---

ISSUE-297: Suspending or offboarding someone now also ends their sign-ins to apps that use Tagaroa (NetBird). Before, an `offline_access` refresh token kept working after the person's sessions were deleted, so the app could keep getting new tokens for an account that was locked out.
