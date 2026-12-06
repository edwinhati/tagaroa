---
"@domains/engineering": patch
"@apps/workspace": patch
"@apps/admin": patch
"@apps/auth": patch
---

ISSUE-380: Domain pages now open with a "Skip to content" link, as the workspace and the back office
already did: a keyboard user jumps past the header and the row of domain tabs to the page
in one key press. The workspace, back office and door are unchanged; they rebuild because
the link now comes from one shared component.
