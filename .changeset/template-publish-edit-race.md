---
"@servers/core": patch
---

ISSUE-292: Publishing a notification draft that another operator moved to a different key, channel or locale a moment earlier now answers 409 and changes nothing. Before, it retired the live version of the original wording and published the draft under the new key, which left the original key with nothing to send.
