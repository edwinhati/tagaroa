import type { NetworkGroup, NetworkUser } from "./network-directory.port";

/** A NetBird group given to a whole subsidiary (`teamId` null) or to a unit. */
export interface GroupAssignment {
  organizationId: string;
  teamId: string | null;
  groupId: string;
}

/** A Tagaroa account and where it sits. */
export interface Person {
  id: string;
  email: string;
  emailVerified: boolean;
  suspended: boolean;
  organizationIds: string[];
  teamIds: string[];
}

/**
 * Which NetBird user an account is, and whether Tagaroa blocked them. `userId` is null
 * once the account is deleted: the link stays, so that NetBird user is blocked, keeps
 * no managed group and is never linked to another account.
 */
export interface AccountLink {
  userId: string | null;
  netbirdUserId: string;
  blocked: boolean;
  /**
   * The groups Tagaroa gave them and NetBird may still hold. A group no longer
   * assigned anywhere stops being managed, so this is what takes it away.
   */
  granted: string[];
}

export interface Change {
  /** Null for a deleted account. */
  userId: string | null;
  before: NetworkUser;
  after: NetworkUser;
  /** The assignments that give the person each of their managed groups: the why. */
  grants: GroupAssignment[];
  /** When this lifts a block Tagaroa made: the link to save once NetBird took it. */
  lifted: AccountLink | null;
}

export interface Plan {
  /**
   * Links to save, before any change is sent: new ones, and ones whose `blocked` or
   * `granted` changed. Saved first, a block whose request then fails is still lifted
   * later, and a group whose removal then fails is still taken away later. Lifting a
   * block is the reverse (`Change.lifted`): forgotten first, an unblock whose request
   * then fails would pass for a block made by hand and never be lifted.
   */
  links: AccountLink[];
  changes: Change[];
}

/** The unit and every unit above it. Stops at a repeated unit, so a loop cannot hang it. */
export const lineage = (
  teamId: string,
  parents: Map<string, string | null>,
) => {
  const seen: string[] = [];
  for (let id: string | null = teamId; id && !seen.includes(id);) {
    seen.push(id);
    id = parents.get(id) ?? null;
  }
  return seen;
};

/**
 * The assignments a person's memberships reach (ADR 0006): their subsidiaries' and
 * their units', and those of every unit above their units. Never a unit below.
 */
export const grantsFor = (
  person: Person,
  assignments: GroupAssignment[],
  parents: Map<string, string | null>,
): GroupAssignment[] => {
  const reach = new Set(
    person.teamIds.flatMap((teamId) => lineage(teamId, parents)),
  );
  return assignments.filter((assignment) =>
    assignment.teamId === null
      ? person.organizationIds.includes(assignment.organizationId)
      : reach.has(assignment.teamId),
  );
};

const sameGroups = (a: string[], b: string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

/**
 * What one pass changes in NetBird. Only managed groups (those assigned anywhere) are
 * set, and one Tagaroa gave is taken away once it is assigned nowhere; every other
 * group a user has is kept. A suspended person is blocked, and unblocked once restored
 * only if Tagaroa was the one that blocked them. A deleted account's NetBird user is
 * blocked for good and loses its managed groups. NetBird's owner is never changed:
 * NetBird refuses to block it.
 */
export const planNetworkAccess = (input: {
  assignments: GroupAssignment[];
  groups: NetworkGroup[];
  links: AccountLink[];
  people: Person[];
  parents: Map<string, string | null>;
  users: NetworkUser[];
}): Plan => {
  const existing = new Set(input.groups.map((group) => group.id));
  // A group deleted in NetBird is skipped, or NetBird would refuse the whole update.
  const assignments = input.assignments.filter((a) => existing.has(a.groupId));
  const managed = new Set(assignments.map((a) => a.groupId));
  const people = new Map(input.people.map((p) => [p.id, p]));
  const users = new Map(input.users.map((u) => [u.id, u]));

  // First sight of a NetBird user: link it by verified email, and only when exactly
  // one NetBird user and one unlinked account share that email.
  const linkedUsers = new Set(input.links.map((link) => link.netbirdUserId));
  const linkedPeople = new Set(input.links.map((link) => link.userId));
  const byEmail = new Map<string, NetworkUser[]>();
  for (const user of input.users) {
    const email = user.email?.toLowerCase();
    if (email) byEmail.set(email, [...(byEmail.get(email) ?? []), user]);
  }
  const fresh: AccountLink[] = [];
  for (const person of input.people) {
    const matches = byEmail.get(person.email.toLowerCase()) ?? [];
    const user = matches[0];
    if (
      matches.length === 1 &&
      user &&
      person.emailVerified &&
      !linkedPeople.has(person.id) &&
      !linkedUsers.has(user.id)
    )
      fresh.push({
        blocked: false,
        granted: [],
        netbirdUserId: user.id,
        userId: person.id,
      });
  }

  const links: AccountLink[] = [];
  const changes: Change[] = [];
  const all = [
    ...input.links.map((link) => ({ isNew: false, link })),
    ...fresh.map((link) => ({ isNew: true, link })),
  ];
  for (const { isNew, link } of all) {
    const before = users.get(link.netbirdUserId);
    if (!before || before.role === "owner") continue;
    const person = link.userId === null ? undefined : people.get(link.userId);
    // A link always has its account, unless the account was deleted (`userId` null).
    if (link.userId !== null && !person) continue;

    const grants = person ? grantsFor(person, assignments, input.parents) : [];
    const wanted = [...new Set(grants.map((grant) => grant.groupId))];
    const ours = new Set([...managed, ...link.granted]);
    const groups = [...before.groups.filter((id) => !ours.has(id)), ...wanted];
    const granted = [
      ...new Set([
        ...wanted,
        ...link.granted.filter((id) => before.groups.includes(id)),
      ]),
    ];
    let blocked = before.blocked;
    let blockedByUs = link.blocked;
    if (!person || person.suspended) {
      blockedByUs ||= !before.blocked;
      blocked = true;
    } else if (link.blocked) {
      blocked = false;
      blockedByUs = before.blocked;
    }

    if (
      isNew ||
      blockedByUs !== link.blocked ||
      !sameGroups(granted, link.granted)
    )
      links.push({ ...link, blocked: blockedByUs, granted });
    if (blocked !== before.blocked || !sameGroups(groups, before.groups))
      changes.push({
        after: { ...before, blocked, groups },
        before,
        grants,
        lifted:
          blockedByUs && !blocked ? { ...link, blocked: false, granted } : null,
        userId: link.userId,
      });
  }
  return { changes, links };
};
