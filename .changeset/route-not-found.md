---
"@apps/workspace": patch
"@apps/admin": patch
"@apps/auth": patch
"@domains/engineering": patch
---

ISSUE-384: An address no page answers now says so in the Tagaroa design ("There's no page at this
address") and offers a button back to the home page, instead of the router's bare
"Not Found" line. The workspace owns every path the proxy doesn't route elsewhere, so a
mistyped or stale link anywhere in the workspace lands here.
