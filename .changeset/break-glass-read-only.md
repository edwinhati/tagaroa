---
"@servers/core": patch
---

ISSUE-267: Record emergency access as used only when it lets a super-admin act. Loading the workspace's domain list and `GET /access-control/me` no longer write an `access.break-glass.used` audit row for every team and permission emergency access would allow, so the audit trail shows real use.
