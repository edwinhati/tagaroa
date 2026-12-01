---
"@servers/core": patch
---

ISSUE-257: The audit trail no longer records "emergency access used" each time a page lists what a super administrator's emergency access allows (the domain list every app loads, and `/access-control/me`). It is still recorded every time the access lets a request through.
