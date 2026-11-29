---
"@servers/core": patch
---

ISSUE-215: A subsidiary takes members past 100. Better Auth caps an organization at 100 members by default, so adding the 101st person to a subsidiary was refused with "Organization membership limit reached".
