---
"@servers/core": patch
---

ISSUE-153: Notifications: publishing a template now refuses anything but a draft, so a stale list can no longer put a retired version back live and a draft discarded while it is being published no longer leaves the wording with no live version, and `GET /api/notifications/templates` applies the `sort` it accepts.
