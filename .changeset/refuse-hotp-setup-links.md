---
"@apps/admin": patch
"@apps/auth": patch
"@apps/workspace": patch
"@domains/engineering": patch
---

ISSUE-253: Two-factor setup no longer shows a manual key for a counter-based (`otpauth://hotp/`) link, whose codes would never match the time-based check at sign-in.
