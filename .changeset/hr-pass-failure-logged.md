---
"@servers/core": patch
---

ISSUE-346: A Frappe HR pass that stops on anything but a Frappe error now logs what kind of error stopped it, as the admin console's "core's log has the reason" promises. Only the error's kind is logged, never its message.
