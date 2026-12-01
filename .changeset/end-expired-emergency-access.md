---
"@servers/core": patch
---

ISSUE-251: Ending emergency access that has already expired now answers 404 instead of stamping a new end time on it, which falsified when the access ended and voided the review already recorded for it.
