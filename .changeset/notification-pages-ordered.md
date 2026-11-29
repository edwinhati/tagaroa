---
"@servers/core": patch
---

ISSUE-221: The notification log and the suppression list order rows by id after the requested sort, so paging through messages that share a status, channel or send time never lists one twice and skips another.
