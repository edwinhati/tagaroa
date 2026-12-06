---
"@apps/workspace": patch
"@apps/admin": patch
"@domains/engineering": patch
"@apps/auth": patch
---

ISSUE-387: Account settings in the workspace now names each section's panel after its tab, so a screen
reader announces "Profile", "Security" or "Sessions" on entering it, and the open tab points at
the panel it controls. A tab panel that takes keyboard focus, here and on a person's page in the
back office, now shows the focus ring instead of an invisible stop. The domain front ends and
the door rebuild only because the shared stylesheet changed.
