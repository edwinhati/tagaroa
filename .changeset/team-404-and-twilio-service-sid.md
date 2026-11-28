---
"@servers/core": patch
---

ISSUE-169: Answer a team created under a subsidiary that does not exist with a 404 instead of a 500. Send SMS through a Twilio messaging service when `TWILIO_FROM` holds its SID (`MG…`): Twilio refused every such message, because the SID went out as the `From` number.
