---
"@servers/core": patch
---

ISSUE-269: Start core when `NOTIFICATION_BATCH_SIZE`, `NOTIFICATION_MAX_ATTEMPTS`, `NOTIFICATION_POLL_MS` or `NOTIFICATION_WEBHOOK_URL` is set but empty. An empty value now means "use the default", as it already did for every other optional setting, instead of failing startup with "must be a positive integer" or "must be a valid URL".
