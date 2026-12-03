# 6. Subsidiaries and units decide NetBird group membership

Date: 2026-12-03

## Status

Accepted. Builds on [ADR 0005](0005-org-unit-tree-from-hr.md): the unit tree that HR fills
now also decides who is in which NetBird group.

Amended under ISSUE-309, while building it: the sync polls every minute instead of
running at once on every membership or suspension change plus every 5 minutes; a deleted
account's NetBird user is blocked; NetBird's owner is left alone. Amended again after
checking the running NetBird: an account links every NetBird user with its email, one per
way of signing in, instead of only a NetBird user that is alone in having it.

Amended under ISSUE-312: a group Tagaroa gave is taken away when it stops being assigned
anywhere.

## Context

NetBird, the company VPN, runs self-hosted on the OCI VM. People sign in to it with their
Tagaroa account: NetBird's built-in Dex sends them to Tagaroa's sign-in page, and Tagaroa
returns only their email and name. Group membership, which NetBird's policies use to decide
who reaches what, is kept by hand in the NetBird dashboard. A transfer in HR moves someone's
unit in Tagaroa but not their NetBird groups. Suspending or offboarding someone revokes
NetBird's sign-in tokens, but a device that is already connected may stay on the network
until NetBird's own login expiry.

NetBird can read groups from a claim in the sign-in token (`jwt_groups_enabled`), but it
applies them only when the person signs in again, so taking someone out of a group would
wait for their next sign-in. Its management API sets a user's groups (`auto_groups`) and
blocks a user (`is_blocked`) immediately.

## Decision

**Tagaroa drives NetBird through its management API.** Core holds a token for a NetBird
service user with the admin role, and a sync keeps NetBird's users in line with Tagaroa.

- **Network access.** A super-admin assigns an existing NetBird group to a subsidiary or a
  unit. This mapping is the only new concept. Tagaroa never creates, renames or deletes a
  NetBird group, and lists NetBird's groups to choose from.
- **It reaches down.** A group assigned to a subsidiary goes to every member of that
  subsidiary. A group assigned to a unit goes to the members of that unit and of every unit
  below it, like other access assigned on a unit. A member of a parent unit does not get a
  group assigned to a unit below it. Only memberships count: business grants, roles and
  labels decide nothing here.
- **Tagaroa owns only the groups it assigns.** A group mapped anywhere is a managed group.
  The sync sets each person's managed groups to exactly what their memberships call for,
  removing a managed group added by hand in NetBird. Each link records the groups Tagaroa
  gave that person, so removing a group's last mapping takes it from everyone Tagaroa gave
  it to. It leaves every other unmapped group alone, so groups kept by hand keep working.
  `groups_propagation_enabled` must be on in NetBird, so a user's devices follow their
  groups.
- **Suspension blocks.** A suspended or offboarded account is blocked in NetBird, which is
  meant to cut off a device that is already connected. Restoring the account unblocks it.
  Tagaroa never unblocks someone it did not block. It forgets its own block only once
  NetBird has taken the unblock, so one that fails is tried again at the next pass.
  Deleting an account keeps its link
  with no account, so its NetBird user is blocked, loses its managed groups and is never
  linked to anyone else. NetBird's owner is never changed, since NetBird refuses to block
  it: an owner who leaves is handled in NetBird by hand.
- **People are linked once.** NetBird creates a user the first time someone signs in. The
  sync links that user to a Tagaroa account by verified email the first time it sees it,
  and stores the link (`netbird.account_link`). After that the link, not the email,
  identifies them, so a changed email cannot move access to someone else. Someone who
  has never signed in to NetBird is skipped until they have.
  One person can have several NetBird users: the embedded Dex makes one per way of
  signing in, so someone with a NetBird password who also signs in with Tagaroa has two,
  with the same email. Each is linked to the account, so a suspension blocks them all.
  NetBird does not verify the email of a NetBird-password user, and only a NetBird admin
  can create one. A NetBird admin who makes one under someone's email gives it that
  person's managed groups, which they could already give it by hand. Likewise, an
  account that changes to a verified email an unlinked NetBird user already has gains
  that user: the verification proves the mailbox is theirs, as at a first link. Links
  already made never move.
- **When it runs.** A full pass runs every minute, and after a mapping changes as soon as
  the pass under way, if any, has finished.
  A pass reads NetBird's users and groups and writes only users that changed, so it is
  cheap enough to poll rather than have `auth` report every membership change. It also
  catches first sign-ins and hand edits in NetBird.
- **Audit.** Every mapping change is audited with its operator. Every change the sync makes
  in NetBird is audited with no actor, the person, the group and why; the activity list
  shows the actor as "NetBird sync".
- **Out of scope.** Policies, networks, resources, routers, posture checks, setup keys and
  peers stay in the NetBird dashboard. They configure the network rather than decide who
  is in it.

## Consequences

- An HR transfer now changes network access too, at the same moment as the unit
  membership. A wrong department in Frappe also takes away the old unit's NetBird groups
  until it is corrected.
- After first signing in to NetBird, a person has only NetBird's default groups until the
  next pass, up to a minute later. A suspension or a move reaches NetBird within a minute
  too.
- Anyone who edits mappings decides network access across the group, so only super-admins
  may. Changing which group a unit gets changes it for everyone below that unit.
- Tagaroa becomes the source of truth for managed groups. A managed group added by hand in
  NetBird is removed at the next pass. To keep a hand-managed exception, use a group that
  is not mapped. A group handed back to manual care must be added again by hand after its
  last mapping is removed.
- If NetBird cannot be reached, nothing changes there and the next pass retries. A failed
  call never counts as "no groups", so an outage never strips access. Until NetBird
  answers, a suspension is not enforced there, so the admin console shows when the last
  pass succeeded.
- The service user's token expires after at most 365 days. Core reports a refused token
  as a failed pass, and an operator replaces the token before it expires.
- Before building, check two things on the running NetBird: that blocking a user
  disconnects their connected devices, and how users who sign in through Dex appear in
  the API (their id and email).
  Checked on 2026-12-03 (Management v0.84.1): blocking a user expires all their peers,
  so they disconnect and cannot sign back in, and NetBird refuses to block the owner. A
  Dex user's id encodes their subject and the connector they came through (`local` for a
  NetBird password), and several people had both kinds; that is why linking was changed
  from one NetBird user per account to one per way of signing in.
- Built in stages under ISSUE-309: core's module, sync and API first, then the admin
  console's screens.
