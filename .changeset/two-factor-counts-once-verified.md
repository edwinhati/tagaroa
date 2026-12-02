---
"@apps/auth": patch
"@apps/admin": patch
"@apps/workspace": patch
"@domains/engineering": patch
---

ISSUE-307: Account settings shows two-factor as set up as soon as the code is verified. Before, closing the recovery codes unsaved left "Set up", which was then refused until the page was reloaded. A sign-out that fails now says so and offers it again, instead of going back to the app as if nothing had been asked.
