import type { AccountLink, GroupAssignment, Member } from "../network-access";

export const NETWORK_ACCESS = Symbol("NETWORK_ACCESS");

export interface SyncStatus {
  succeededAt: Date | null;
  failedAt: Date | null;
  failure: string | null;
}

export interface NetworkAccessRepository {
  assignments(): Promise<GroupAssignment[]>;
  /** Replace the groups given to a subsidiary (`teamId` null) or to one of its units. */
  replaceAssignments(
    organizationId: string,
    teamId: string | null,
    groupIds: string[],
  ): Promise<void>;
  /** Whether the subsidiary exists and, given a unit, the unit is one of its own. */
  scopeExists(organizationId: string, teamId: string | null): Promise<boolean>;
  links(): Promise<AccountLink[]>;
  saveLinks(links: AccountLink[]): Promise<void>;
  members(): Promise<Member[]>;
  /** Every unit's parent, or null at the top. */
  parents(): Promise<Map<string, string | null>>;
  status(): Promise<SyncStatus>;
  recordPass(failure: string | null): Promise<void>;
}
