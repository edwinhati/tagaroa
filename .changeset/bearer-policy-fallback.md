---
"@servers/core": patch
---

ISSUE-276: Apply the administration policy to the session a request actually acts as when it also carries a bearer header Better Auth ignores (a bad signature, or a tab after "Bearer"), instead of skipping the policy or judging the wrong session.
