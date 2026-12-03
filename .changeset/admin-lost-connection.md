---
"@apps/admin": patch
---

ISSUE-311: A back office request that gets no answer now says what failed, instead of the browser's own error text. A template can no longer be closed while its draft is being saved: the discarded draft was still stored, and the save then closed the next template opened.
