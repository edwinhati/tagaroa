---
"@apps/admin": patch
---

ISSUE-213: The subsidiary rosters read the whole group page by page in a fixed order, so a group of more than 100 accounts no longer shows one person twice and leaves another out when an account changes between pages.
