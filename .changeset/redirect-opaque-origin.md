---
"@apps/auth": patch
---

ISSUE-196: The sign-in door no longer follows a `?redirect=` with an opaque origin (`javascript:`, `data:`) when an entry in `VITE_TRUSTED_REDIRECT_ORIGINS` has no scheme, such as `localhost:3002`. Such an entry now trusts nothing, where before it trusted every opaque origin.
