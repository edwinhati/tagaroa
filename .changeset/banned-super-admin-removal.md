---
"@servers/core": patch
---

A super administrator who is the only active one can now remove, or take the role from, a super administrator who is already suspended. Core used to refuse that as "the last active super administrator", though the suspended account was not active.
