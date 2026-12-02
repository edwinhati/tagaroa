---
"@servers/core": patch
---

ISSUE-307: Offboarding someone now also refuses a sign-in that was waiting on its second factor and is finished while the offboarding runs. Before, it could leave a suspended person signed in.
