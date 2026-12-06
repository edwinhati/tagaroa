---
"@domains/engineering": patch
"@apps/workspace": patch
"@apps/admin": patch
"@apps/auth": patch
---

ISSUE-391: Domain pages now show the sea focus ring on every header link. The domain tabs used to
mark focus with only a 1px underline tint, which hardly changed on the current domain, and
the Admin link only underlined. Admin is now the same quiet button as Sign out beside it,
so it also takes the 44px touch size. The workspace, back office and door are unchanged;
they rebuild because they share `@repo/shell`.
