---
"@servers/core": patch
---

ISSUE-228: `/admin/create-user` now refuses `data` fields apps/admin never sets, such as `twoFactorEnabled` or `emailVerified`, with `USER_FIELD_NOT_EDITABLE`, as `/admin/update-user` already did. An account issued with `twoFactorEnabled` set and no factor could not finish a password sign-in.
