---
"@servers/core": patch
---

ISSUE-208: Core now refuses to start when `NOTIFICATION_POLL_MS` is above 2147483647. A longer timer was clamped to 1 ms, so the dispatcher polled the queue in a tight loop instead of rarely.
