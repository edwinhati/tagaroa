---
"@servers/core": patch
---

ISSUE-326: Setting a person's name to something that is not text, such as null, is refused as invalid instead of failing with a server error or being saved as "5".
