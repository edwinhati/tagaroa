---
"@apps/admin": patch
---

ISSUE-314: With no connection, issuing an account or a new password, requesting or approving factor recovery, offboarding, and recording an access review now fail at once with the reason. Before, the dialog waited without a word and could not be closed. An identity role, emergency access, a grant, a business role, a position, a subsidiary or a team sends what was submitted, not what the form was changed to while it waited. An act on one person's page no longer reaches the person opened next: "Revoke all sessions" or "Delete account" could.
