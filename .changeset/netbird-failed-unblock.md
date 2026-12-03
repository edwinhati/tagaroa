---
"@servers/core": patch
---

ISSUE-313: Restoring someone while NetBird refuses the unblock no longer leaves them blocked there for good: the unblock is tried again until NetBird takes it. The activity list names the NetBird sync for the changes it makes, instead of "Deleted operator".
