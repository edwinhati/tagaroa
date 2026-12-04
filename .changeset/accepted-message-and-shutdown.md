---
"@servers/core": patch
---

ISSUE-325: An SMS or WhatsApp message the provider accepted is no longer sent again when its reply cannot be read. Core no longer starts a NetBird sync while it is shutting down, which could cut one off halfway.
