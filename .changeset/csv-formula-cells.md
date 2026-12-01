---
"@apps/admin": patch
"@apps/auth": patch
"@apps/workspace": patch
"@domains/engineering": patch
---

ISSUE-212: A table exported to CSV keeps a cell that starts like a formula (`=`, `+`, `-`, `@`, their full-width forms, or a tab or line break) as text, whatever type the value has, so a spreadsheet no longer runs a value like a display name as a formula. Plain numbers are left as they are.
