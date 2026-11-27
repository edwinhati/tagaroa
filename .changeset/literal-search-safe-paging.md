---
"@servers/core": patch
---

A `%` or `_` typed into a notification or suppression search matches only itself instead of acting as a wildcard. A `?page=` too large to be an exact integer falls back to page 1 instead of failing with a server error. A message whose text contains `{{constructor}}` or `{{toString}}` is sent as written instead of with JavaScript source pasted in.
