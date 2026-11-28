---
"@servers/core": patch
---

ISSUE-167: Answer two more unique-index collisions with a 409 instead of a 500: publishing a notification draft while another version of the same wording is being published, and creating a subsidiary whose slug is taken (whether by an earlier subsidiary or by one created at the same moment).
