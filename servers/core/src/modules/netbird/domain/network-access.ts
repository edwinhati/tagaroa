import type { NetworkGroup, NetworkUser } from "./network-directory.port";

/** A NetBird group given to a whole subsidiary (`teamId` null) or to a unit. */
export interface GroupAssignment {
  organizationId: string;
  teamId: string | null;
  groupId: string;
}

/** A Tagaroa account and where it sits. */
export interface Member {
  id: string;
  email: string;
  emailVerified: boolean;
  suspended: boolean;
  organizationIds: string[];
  teamIds: string[];
}

/** Which NetBird user an account is, and whether Tagaroa blocked them. */
export interface AccountLink {
  userId: string;
  netbirdUserId: string;
  blocked: boolean;
}

export interface Change {
  userId: string;
  before: NetworkUser;
  after: NetworkUser;
}

export interface Plan {
  /**
   * Links to save, before any change is sent: new ones, and ones whose `blocked`
   * changed. Saved first, a block whose request then fails is still lifted later.
   */
  links: AccountLink[];
  changes: Change[];
}

/** The unit and every unit above it. Stops at a repeated unit, so a loop cannot hang it. */
const lineage = (teamId: string, parents: Map<string, string | null>) => {
  const seen: string[] = [];
  for (let id: string | null = teamId; id && !seen.includes(id);) {
    seen.push(id);
    id = parents.get(id) ?? null;
  }
  return seen;
};

/** The groups a member's memberships call for (ADR 0006): reaching down, never up. */
export const wantedGroups = (
  member: Member,
  assignments: GroupAssignment[],
  parents: Map<string, string | null>,
): Set<string> => {
  const reach = new Set(
    member.teamIds.flatMap((teamId) => lineage(teamId, parents)),
  );
  return new Set(
    assignments
      .filter((assignment) =>
        assignment.teamId === null
          ? member.organizationIds.includes(assignment.organizationId)
          : reach.has(assignment.teamId),
      )
      .map((assignment) => assignment.groupId),
  );
};

const sameGroups = (a: string[], b: string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

/**
 * What one pass changes in NetBird. Only managed groups (those assigned anywhere) are
 * set; every other group a user has is kept. A suspended member is blocked, and
 * unblocked once restored only if Tagaroa was the one that blocked them.
 */
export const planNetworkAccess = (input: {
  assignments: GroupAssignment[];
  groups: NetworkGroup[];
  links: AccountLink[];
  members: Member[];
  parents: Map<string, string | null>;
  users: NetworkUser[];
}): Plan => {
  const existing = new Set(input.groups.map((group) => group.id));
  // A group deleted in NetBird is skipped, or NetBird would refuse the whole update.
  const assignments = input.assignments.filter((a) => existing.has(a.groupId));
  const managed = new Set(assignments.map((a) => a.groupId));
  const members = new Map(input.members.map((m) => [m.id, m]));
  const users = new Map(input.users.map((u) => [u.id, u]));

  // First sight of a NetBird user: link it by verified email, and only when exactly
  // one NetBird user and one unlinked account share that email.
  const linkedUsers = new Set(input.links.map((link) => link.netbirdUserId));
  const linkedMembers = new Set(input.links.map((link) => link.userId));
  const byEmail = new Map<string, NetworkUser[]>();
  for (const user of input.users) {
    const email = user.email?.toLowerCase();
    if (email) byEmail.set(email, [...(byEmail.get(email) ?? []), user]);
  }
  const fresh: AccountLink[] = [];
  for (const member of input.members) {
    const matches = byEmail.get(member.email.toLowerCase()) ?? [];
    const user = matches[0];
    if (
      matches.length === 1 &&
      user &&
      member.emailVerified &&
      !linkedMembers.has(member.id) &&
      !linkedUsers.has(user.id)
    )
      fresh.push({ blocked: false, netbirdUserId: user.id, userId: member.id });
  }

  const links: AccountLink[] = [];
  const changes: Change[] = [];
  const all = [
    ...input.links.map((link) => ({ isNew: false, link })),
    ...fresh.map((link) => ({ isNew: true, link })),
  ];
  for (const { isNew, link } of all) {
    const member = members.get(link.userId);
    const before = users.get(link.netbirdUserId);
    if (!member || !before) continue;

    const wanted = wantedGroups(member, assignments, input.parents);
    const groups = [
      ...before.groups.filter((id) => !managed.has(id)),
      ...wanted,
    ];
    let blocked = before.blocked;
    let blockedByUs = link.blocked;
    if (member.suspended) {
      blockedByUs ||= !before.blocked;
      blocked = true;
    } else if (link.blocked) {
      blocked = false;
      blockedByUs = false;
    }

    if (isNew || blockedByUs !== link.blocked)
      links.push({ ...link, blocked: blockedByUs });
    if (blocked !== before.blocked || !sameGroups(groups, before.groups))
      changes.push({
        after: { ...before, blocked, groups },
        before,
        userId: member.id,
      });
  }
  return { changes, links };
};
