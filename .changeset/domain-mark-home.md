---
"@domains/engineering": patch
"@apps/workspace": patch
"@apps/admin": patch
"@apps/auth": patch
---

ISSUE-383: Domain pages now link their Tagaroa mark back to the workspace home, as the workspace and
the back office already did, so someone in a domain is one click (or one Tab and Enter)
from home instead of reaching for the browser's address bar. The workspace, back office
and door are unchanged; they rebuild because the domain header comes from `@repo/shell`.
