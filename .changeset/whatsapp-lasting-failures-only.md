---
"@servers/core": patch
---

ISSUE-258: A failed WhatsApp delivery now suppresses the number only when Meta's error says it cannot receive WhatsApp (131026 or 131021) or the recipient opted out (131050). A rate limit, the 24-hour window, Meta declining one message or a generic error bounces that message without blocking every later one to a working number.
