---
"@apps/admin": minor
"@servers/core": patch
"@apps/auth": patch
"@apps/workspace": patch
"@domains/engineering": patch
---

ISSUE-309: Subsidiaries lets a super-admin choose NetBird groups for a subsidiary and for each unit, shows when NetBird last synced, and warns when the sync is failing or has stalled. A person's Access tab shows which NetBird groups reach them and why. Until core has its NetBird settings, unit rows stay hidden and the rest says the sync is off.
