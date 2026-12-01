---
"@servers/core": patch
---

ISSUE-259: A jsonb value read back as a string that looks like a JSON number, boolean, null or quoted string now stays a string instead of changing type.
