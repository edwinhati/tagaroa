/** What core answers about network access (ADR 0006). */

/** A NetBird group, as NetBird names it. */
export interface NetworkGroup {
  id: string;
  name: string;
}

/** A NetBird group given to a whole subsidiary (`teamId` null) or to a unit and every unit below it. */
export interface NetworkGroupAssignment {
  organizationId: string;
  teamId: string | null;
  groupId: string;
}

/** Whether the sync is on, and how its last passes went. */
export interface NetworkAccessStatus {
  configured: boolean;
  succeededAt: Date | null;
  failedAt: Date | null;
  failure: string | null;
}

/**
 * An assignment that reaches one person. `throughTeamId` is their own unit below the
 * assigned one that it reaches them through, or null when they are in the assigned
 * unit itself or it is the subsidiary's.
 */
export interface NetworkGrant extends NetworkGroupAssignment {
  throughTeamId: string | null;
}

/**
 * One person's network access: their linked NetBird users (one per way they sign in to
 * NetBird, none until they first do) and the assignments that reach them.
 */
export interface PersonNetworkAccess {
  netbirdUserIds: string[];
  blockedByTagaroa: boolean;
  grants: NetworkGrant[];
}
