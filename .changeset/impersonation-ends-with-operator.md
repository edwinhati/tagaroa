---
"@servers/core": patch
---

ISSUE-305: Suspending, offboarding, deleting or recovering an operator, issuing them a new password, revoking all their sessions, or taking away the role that allows impersonation now also ends any session they opened as someone else. Before, that session kept working until it expired.
