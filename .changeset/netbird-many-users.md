---
"@servers/core": patch
"@apps/admin": patch
"@apps/auth": patch
"@apps/workspace": patch
"@domains/engineering": patch
---

ISSUE-309: The NetBird sync links every NetBird user with a person's verified email to their account, not only when exactly one has it. NetBird keeps a separate user for each way someone signs in (a NetBird password, or their Tagaroa account), so people with both were never linked; now a suspension blocks all of them. Core's read of a person's network access lists all their linked NetBird users, and each audited NetBird change names the NetBird user it changed.
