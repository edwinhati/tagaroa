---
"@apps/auth": patch
"@apps/admin": patch
"@apps/workspace": patch
"@domains/engineering": patch
---

ISSUE-314: With no connection, saving a display name or removing a passkey now fails at once and says so. Before, it waited without a word and could not be canceled.
