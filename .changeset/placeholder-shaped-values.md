---
"@servers/core": patch
---

ISSUE-170: Send a notification value that reads like a placeholder exactly as written. A display name of `{{password}}` used to go out as the temporary password in the onboarding and password-reset emails, because the send step took it for the password's slot. On any other message the same text stopped delivery: every attempt failed until the message gave up. Such a value is now kept out of the message log the same way a secret is, so the log shows `{{name}}` where it stood. Two values that only form a placeholder side by side are refused when the message is queued.
