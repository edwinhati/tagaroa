---
"@servers/core": patch
---

ISSUE-307: If one message's result cannot be saved, the service still waits for the other messages it is sending before it shuts down. Before, one could be sent twice.
