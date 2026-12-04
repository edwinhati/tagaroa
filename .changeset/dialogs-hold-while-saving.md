---
"@apps/admin": patch
---

ISSUE-347: The identity role, business access, emergency access and new subsidiary dialogs stay open until their save finishes, and a template's publish and discard wait for the other to finish. A save that finished late no longer closed, or cleared, the dialog opened after it.
