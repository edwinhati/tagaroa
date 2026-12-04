---
"@servers/core": patch
---

ISSUE-340: Two people linking the same Frappe HR company, or the same subsidiary, at the same moment now get a 409 telling the second to reload, instead of a server error.
