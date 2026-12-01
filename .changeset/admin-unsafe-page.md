---
"@apps/admin": patch
---

ISSUE-285: A paged table opened with a page number too large for core to honour, such as `?page=1e21`, now starts on page one, as core already did. Before, the table showed that page number over page one's rows, and its Previous button went nowhere.
