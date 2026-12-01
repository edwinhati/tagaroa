---
"@servers/core": patch
---

ISSUE-207: Changing a business-access assignment's expiry after someone else has revoked it now answers 404 "Assignment not found." instead of 200 with no data, and no longer writes an "expiry updated" event to the audit trail for a change that never happened.
