---
"@servers/core": patch
---

ISSUE-306: An admin or subsidiary request that sends a person's id as a list is refused. Before, it skipped the rule that only a super administrator may act on a privileged account, ended no sessions and was not recorded: helpdesk could reset a super administrator's password.
