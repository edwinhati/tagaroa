---
"@servers/core": patch
---

ISSUE-301: A super administrator impersonating someone can no longer change that person's own account: their name, password, passkeys, two-factor setup, sessions or app consents. Before, only administration and subsidiary writes were refused, so a passkey added while impersonating kept signing in as that person, and the trail named them as the one who added it.
