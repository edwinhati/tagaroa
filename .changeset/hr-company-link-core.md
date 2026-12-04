---
"@apps/auth": patch
"@apps/workspace": patch
"@domains/engineering": patch
"@servers/core": patch
---

ISSUE-334: Core records how each Frappe HR pass went, lists Frappe's companies, and lets a super-admin choose which company a subsidiary syncs from. The choice is audited and starts a pass at once.
