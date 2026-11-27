---
"@servers/core": patch
---

ISSUE-151: The first day of the notification overview's 14-day chart counts every message sent that day. It used to count only those sent after the current time of day, so the first bar read too low.
