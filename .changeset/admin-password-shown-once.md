---
"@apps/admin": patch
---

ISSUE-304: A password shown once is harder to lose: the dialog cannot be closed while it is being issued, the page behind a reissued password reloads only after the password is closed, and an approved recovery keeps it on screen if the list then fails to load. Reissuing no longer says "No personal email is on file" when the address could not be read. Revoking every session updates the list on the person's page.
