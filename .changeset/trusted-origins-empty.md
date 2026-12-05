---
"@servers/core": patch
---

ISSUE-365: Core now starts when `TRUSTED_ORIGINS` is empty or has a stray comma. An empty value counts as unset, as other settings already do, and a blank entry is skipped, as in `PASSKEY_ORIGINS`.
