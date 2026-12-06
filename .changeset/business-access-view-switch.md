---
"@apps/admin": patch
"@apps/auth": patch
"@apps/workspace": patch
"@domains/engineering": patch
---

ISSUE-395: Business access: the Assignments / Roles switch is now built from the shared ghost button. Tabbing
to it shows the same sea focus ring as every other control (it fell back to the browser outline),
and on a phone or touch screen each choice is a 44px target instead of a 28px one. The shared
styles gain the current-page fill this needs; nothing changes in the other apps.
