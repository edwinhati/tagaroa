---
"@servers/core": patch
---

ISSUE-308: The hourly HR sync reads an employee again before changing anything, so a correction made in HR while the sync runs is no longer undone.
