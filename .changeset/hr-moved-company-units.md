---
"@servers/core": patch
---

ISSUE-343: A Frappe HR company moved to another subsidiary gets its departments as units there, and its people are placed in them. Before, every employee in a department failed to sync after the move, because the sync kept placing them in the old subsidiary's unit.
