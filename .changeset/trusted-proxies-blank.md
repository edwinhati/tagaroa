---
"@servers/core": patch
---

ISSUE-366: Core now starts when `AUTH_TRUSTED_PROXIES` has a stray comma: a blank entry is skipped, as in `TRUSTED_ORIGINS` and `PASSKEY_ORIGINS`. A value that lists nothing (`,`) is still refused.
