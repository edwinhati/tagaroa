---
"@servers/core": patch
---

ISSUE-164: A WhatsApp opt-out or failure reported by Meta now suppresses the number in the same `+`-prefixed (E.164) form sends use, so later WhatsApp messages to that number are refused. Before, Meta's bare WhatsApp ID was stored, and no send ever matched it.
