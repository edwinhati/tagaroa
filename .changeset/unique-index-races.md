---
"@servers/core": patch
---

ISSUE-157: Answer two unique-index collisions properly instead of with a 500: an edited notification draft whose new key, channel or language already has that version number is refused with a 409, and two identical business-access grants sent at once both get the one assignment that was created (or a 409 if it is already gone).
