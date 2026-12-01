---
"@apps/admin": patch
"@apps/auth": patch
"@apps/workspace": patch
"@domains/engineering": patch
---

ISSUE-191: An inline script that carries a `data-src` attribute is now hashed into the web Content-Security-Policy, so the browser runs it instead of blocking it.
