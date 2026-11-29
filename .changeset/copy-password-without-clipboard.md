---
"@apps/admin": patch
---

ISSUE-216: Copying a temporary password in a browser without the Clipboard API now says "Select it", as a refused copy does, instead of the button doing nothing. Copying again within four seconds keeps "Copied" for its own four seconds rather than losing it to the first copy's reset.
