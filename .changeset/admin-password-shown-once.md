---
"@apps/admin": patch
---

ISSUE-304: A password shown once can no longer be lost: the dialog cannot be closed while it is being issued, and an approved recovery keeps it on screen if the list then fails to load. Reissuing no longer says "No personal email is on file" when the address could not be read. Revoking every session updates the list on the person's page.
