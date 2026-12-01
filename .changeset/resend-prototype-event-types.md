---
"@servers/core": patch
---

ISSUE-237: A Resend webhook whose event type names an Object.prototype member, such as toString, is now ignored instead of answering 500 and being retried forever.
