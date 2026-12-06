---
"@apps/auth": patch
---

ISSUE-396: Sign-in door: a field's hint is now read out with the field. A screen-reader user choosing a
new password hears "12 characters minimum" on reaching the field, not only after a refused
submit, and the temporary-password field says it comes from the welcome email. The
"Forgot password?" link beside the password label stays a link of its own.
