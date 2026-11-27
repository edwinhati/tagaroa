---
"@servers/core": patch
---

ISSUE-149: A `%`, `_` or `\` typed into a notification or suppression search matches only itself instead of acting as a wildcard or escape. A `?page=` too large to be an exact integer falls back to page 1 instead of failing with a server error. A template naming `{{constructor}}` or `{{toString}}` without supplying it is refused like any other missing variable, instead of being sent with JavaScript source pasted in.
