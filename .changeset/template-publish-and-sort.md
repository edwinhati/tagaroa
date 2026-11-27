---
"@servers/core": patch
---

Notifications: publishing a template now refuses anything but a draft, so a stale list can no longer put a retired version back live, and `GET /api/notifications/templates` applies the `sort` it accepts.
