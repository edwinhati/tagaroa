---
"@apps/admin": patch
"@servers/core": patch
---

ISSUE-268: Keep message text out of core's log when a channel has no provider outside production. The log line now names the channel, destination and message id only, so a temporary password sent by SMS or email no longer lands in the development log; the admin screen that issues it still shows it. The admin Notifications overview's console-mode banner now says the log notes each message without its text.
