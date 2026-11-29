---
"@apps/admin": patch
"@apps/auth": patch
"@apps/workspace": patch
"@domains/engineering": patch
---

ISSUE-212: A table exported to CSV keeps text that starts with `=`, `+`, `-` or `@` as text, so a spreadsheet no longer runs a value like a display name as a formula.
