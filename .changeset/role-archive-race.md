---
"@servers/core": patch
---

ISSUE-284: Editing or archiving an access role that another operator archived a moment earlier now answers 404 and records nothing, instead of reporting success and writing a second audit entry.
