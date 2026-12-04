# 5. Units form a tree, and HR places people in it

Date: 2026-12-02

## Status

Accepted. Amends [ADR 0004](0004-hr-record-drives-joiners-and-leavers.md): HR now sets a
person's subsidiary and unit memberships, and moves them on a transfer.

## Context

Tagaroa had two levels: a subsidiary, and flat teams inside it. The group organises people
as division → department → team, but not every company uses every level. One may have only
teams, a department with no division above it, or a department with no teams below it.
Frappe HR already records this as a Department tree (`parent_department`) under each
Company, and every Employee names one company and one department.

ADR 0004 left every subsidiary and team grant to an administrator, so a transfer in HR did
nothing here. The person kept their old teams until someone noticed.

## Decision

**One tree of units per subsidiary.** A unit is a Better Auth team with two Tagaroa
columns: `parent_team_id`, the unit above it or none, and `kind`, one of `division`,
`department` or `team`. Any level may be missing, so a unit's parent is any unit of the
same subsidiary. Units are one table, not three, so a Frappe tree that is deeper or
shallower than three levels still fits.

- **The label decides nothing.** Frappe's Department has no level field. A synced unit
  starts as `department`, and an administrator may relabel it. Access follows the tree,
  never the label, just as a team's name never decided anything.
- **Access reaches down, never up.** A business grant or emergency elevation on a unit
  reaches every unit below it. A grant on a unit holds only while its holder is a member
  of that unit, as it did for teams. Membership itself is not inherited: a member of a
  department is not a member of its teams, and sees only the domain bound to their own
  unit.
- **The holding company is a subsidiary.** Units need a subsidiary, so the holding company
  is registered as one. Every Frappe Company then maps to one subsidiary in the same way.
- **HR places people.** An Employee's company and department set their subsidiary and unit
  membership when they join. A change of either moves them, audited as from Frappe HR:
  a new department leaves the old unit; a new company leaves the old subsidiary and every
  unit in it. Only where HR last placed them is left, so a membership an administrator
  added by hand stays. Leaving revokes the grants on what was left, as it does when an
  administrator removes someone, and coming back does not restore them. A transfer never
  adds a grant. Suspended and privileged accounts are never placed. Someone HR offboards
  and later rehires is placed afresh.
- **Mappings.** `hr.company_subsidiary` names the subsidiary for each synced Frappe Company;
  a company without a row is not synced at all. A super-admin sets it on the admin
  console's Subsidiaries page, one company per subsidiary. `hr.department_unit` links each Frappe
  Department to its unit: the sync adds a row for each unit it creates, and an
  administrator adds one to match an existing team before the first sync.
- **Positions.** While a person's company is synced into the subsidiary HR placed them
  in, their Designation is the title of their position there and their Reports To is its
  manager, once that employee has an account. HR owns that position: an administrator's
  edit is replaced on the next pass. A record with no designation leaves it alone, a
  manager the position rules refuse is left out, and group-level positions stay manual.
- **Units are never deleted by the sync.** A department that disappears or is disabled in
  Frappe keeps its unit, because deleting a unit drops its members.
- **Unchanged from ADR 0004:** business roles and privileged accounts stay manual. Branch
  is not synced; nothing in Tagaroa depends on where a person works.
- **Today's teams** become top-level units of kind `team` under their subsidiary. An
  administrator matches each one to its Frappe department, or places it in the tree.

## Consequences

- A permission check on a unit walks up its parents, one query per level. Trees are a few
  levels deep; a recursive query is the upgrade if that changes.
- Nothing in the database stops a parent from belonging to another subsidiary, or a loop
  longer than one unit. Whatever sets a parent (the sync, the admin console) refuses both.
  The permission check stops at a repeated unit, so a loop cannot hang it.
- Deleting a unit makes its children top-level units, so access granted above the deleted
  unit stops reaching them until they are placed again. It never widens access.
- Who edits Department and Employee in Frappe now also decides unit membership. A wrong
  department takes a person out of their old unit at the next sync and revokes their
  grants there; correcting it puts them back, but an administrator must grant again.
- A department created in Frappe since the last hourly pass has no unit yet. A webhook
  for someone moved into it takes them out of their old unit and places them in the
  subsidiary only; the next pass creates the unit and completes the move.
- Renaming a Department's id in Frappe looks like a new department: the sync creates a new
  unit and moves everyone to it, which revokes grants on the old one. Change
  `hr.department_unit` to the new id first.
- A department's unit is the one linked to it in the subsidiary its company syncs into
  now. A company moved to another subsidiary gets new units there and its people move to
  them; the old subsidiary's units stay, unlinked.
- Moving someone to a company that is not synced changes nothing here, so a missing mapping
  never strips a whole company. An administrator removes their old memberships.
- The sync places someone once per change in HR. Memberships an administrator removes by
  hand, including by offboarding, are not put back; whoever restores the account adds them.
- Built in stages under ISSUE-282: the tree and its access rules first, then the Frappe
  sync and transfers, then the admin console's tree.
