---
"@domains/engineering": patch
"@apps/workspace": patch
"@apps/admin": patch
"@apps/auth": patch
---

ISSUE-391: Domain pages now show the sea focus ring on every header link. The domain tabs used to
mark focus with only a 1px underline tint, which hardly changed on the current domain, and
the Admin link only underlined. Admin is now the same quiet button as Sign out beside it,
so it also takes the 44px touch size. Buttons everywhere (workspace, back office, door and
domains) now draw their 3px sea focus ring; the shared stylesheet had cancelled it, leaving
only a 1px border.
