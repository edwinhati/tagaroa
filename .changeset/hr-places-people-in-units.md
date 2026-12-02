---
"@servers/core": minor
---

ISSUE-282: The Frappe HR sync now builds units from each mapped company's Department tree and places active employees in their subsidiary and department's unit. A transfer in HR moves them, leaving only where HR last put them. Companies are mapped in `hr.company_subsidiary`; see docs/security/frappe-hr-setup.md.
