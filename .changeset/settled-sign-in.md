---
"@servers/core": patch
---

ISSUE-304: A password typed without its second factor no longer ends one of the person's three sessions, and is no longer recorded as a sign-in; the sign-in is recorded when the second factor passes. The same holds for an expired temporary password. A search that contains a NUL character no longer answers 500.
