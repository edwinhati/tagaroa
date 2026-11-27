---
"@servers/core": patch
---

The hourly HR pass now fails when Frappe returns no employee list (a 404, or an answer with no data) instead of reading it as nobody working there.
