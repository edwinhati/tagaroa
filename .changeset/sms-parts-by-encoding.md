---
"@apps/admin": patch
---

ISSUE-270: Count SMS parts in the template editor the way carriers bill them. Text with an emoji or another character outside the GSM-7 alphabet now counts as UCS-2 (70 characters alone, 67 per part), and `€`, `{`, `}`, `[`, `]`, `~`, `^`, `|` and `\` count as two characters, so the editor no longer under-reports the parts a message costs.
