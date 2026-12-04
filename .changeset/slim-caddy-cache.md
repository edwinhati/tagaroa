---
"@apps/admin": patch
"@apps/auth": patch
"@apps/workspace": patch
"@domains/engineering": patch
---

ISSUE-342: The image's Caddy build step no longer keeps Go's caches, so the build cache every app build pulls is the binary's size, not 600 MB.
