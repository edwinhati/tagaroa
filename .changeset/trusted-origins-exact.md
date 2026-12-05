---
"@servers/core": patch
---

ISSUE-367: Core now refuses a `TRUSTED_ORIGINS` entry with a path, query or wildcard in every environment, with a message that names the setting. Outside production these passed the check and then stopped startup inside Nest's CSRF guard. Unset, `TRUSTED_ORIGINS` is now the origin of `BETTER_AUTH_URL` rather than the whole URL.
