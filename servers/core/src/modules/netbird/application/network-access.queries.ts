import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import type {
  NetworkAccessStatus,
  NetworkGroup,
  NetworkGroupAssignment,
  PersonNetworkAccess,
} from "@repo/contracts/netbird";

import { grantsFor, lineage } from "../domain/network-access";
import {
  NETWORK_DIRECTORY,
  type NetworkDirectory,
} from "../domain/network-directory.port";
import {
  NETWORK_ACCESS,
  type NetworkAccessRepository,
} from "../domain/repositories/network-access.repository";
import { NOT_CONFIGURED } from "./use-cases/assign-groups.use-case";

/** What the admin console reads about network access. */
@Injectable()
export class NetworkAccessQueries {
  constructor(
    @Inject(NETWORK_DIRECTORY) private readonly directory: NetworkDirectory,
    @Inject(NETWORK_ACCESS)
    private readonly repository: NetworkAccessRepository,
  ) {}

  async status(): Promise<NetworkAccessStatus> {
    return {
      configured: this.directory.configured,
      ...(await this.repository.status()),
    };
  }

  groups(): Promise<NetworkGroup[]> {
    if (!this.directory.configured)
      throw new ServiceUnavailableException(NOT_CONFIGURED);
    return this.directory.groups();
  }

  assignments(): Promise<NetworkGroupAssignment[]> {
    return this.repository.assignments();
  }

  /** Which assignments reach this person and why, from Tagaroa's side alone. */
  async person(userId: string): Promise<PersonNetworkAccess> {
    // ponytail: reads everyone to find one person; a per-person query if this gets hot.
    const [assignments, links, people, parents] = await Promise.all([
      this.repository.assignments(),
      this.repository.links(),
      this.repository.people(),
      this.repository.parents(),
    ]);
    const person = people.find((candidate) => candidate.id === userId);
    const personLinks = links.filter(
      (candidate) => candidate.userId === userId,
    );
    // A unit's group reaches someone in a unit below it: name that unit, the why.
    const through = (teamId: string | null) =>
      teamId === null || person?.teamIds.includes(teamId)
        ? null
        : (person?.teamIds.find((own) =>
            lineage(own, parents).includes(teamId),
          ) ?? null);
    return {
      blockedByTagaroa: personLinks.some((link) => link.blocked),
      grants: person
        ? grantsFor(person, assignments, parents).map((grant) => ({
            ...grant,
            throughTeamId: through(grant.teamId),
          }))
        : [],
      netbirdUserIds: personLinks.map((link) => link.netbirdUserId),
    };
  }
}
