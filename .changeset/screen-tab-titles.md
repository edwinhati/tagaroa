---
"@apps/admin": patch
"@domains/engineering": patch
---

ISSUE-390: Each admin screen now names itself in the browser tab and history, most specific first
("People · Admin · Tagaroa", "Delivery log · Admin · Tagaroa"), instead of every screen
reading "Admin - Tagaroa". Screen readers announce the screen on a full load, and several
admin tabs can be told apart. Tab titles across the apps share one separator ("·"), as
the sign-in screens already did: "Admin · Tagaroa", "Engineering · Tagaroa".
