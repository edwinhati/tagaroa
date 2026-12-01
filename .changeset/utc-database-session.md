---
"@servers/core": patch
---

ISSUE-264: Send a queued notification at once on a database server that is not set to UTC. Core now holds its database session to UTC, so times Postgres stamps (`now()`) agree with the times core writes and reads; before, a server in Asia/Jakarta kept every new message waiting seven hours and showed audit times seven hours off.
