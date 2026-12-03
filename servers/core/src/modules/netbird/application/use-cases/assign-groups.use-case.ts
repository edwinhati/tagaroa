import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";

import { conflictOnUniqueViolation } from "../../../../platform/database/unique-violation";
import {
  AUDIT_TRAIL,
  type AuditTrail,
} from "../../../audit/application/audit.facade";
import {
  type Operator,
  requireFresh,
  requireOwnSession,
} from "../../../auth/session-policy";
import {
  NETWORK_DIRECTORY,
  type NetworkDirectory,
} from "../../domain/network-directory.port";
import {
  NETWORK_ACCESS,
  type NetworkAccessRepository,
} from "../../domain/repositories/network-access.repository";
import { NETWORK_SYNC, type NetworkSync } from "../ports/network-sync.port";

const FRESH = "Sign in again before changing network access.";
export const NOT_CONFIGURED = "NetBird is not configured.";

/**
 * A super-admin sets the NetBird groups a subsidiary or unit gives its members
 * (ADR 0006). Only groups that exist in NetBird can be chosen. A pass applies it at once.
 */
@Injectable()
export class AssignGroupsUseCase {
  constructor(
    @Inject(NETWORK_DIRECTORY) private readonly directory: NetworkDirectory,
    @Inject(NETWORK_ACCESS)
    private readonly repository: NetworkAccessRepository,
    @Inject(AUDIT_TRAIL) private readonly audit: AuditTrail,
    @Inject(NETWORK_SYNC) private readonly sync: NetworkSync,
  ) {}

  async execute(
    input: {
      organizationId: string;
      teamId: string | null;
      groupIds: string[];
    },
    actor: Operator,
  ): Promise<void> {
    requireOwnSession(actor);
    requireFresh(actor, FRESH);
    if (
      !(await this.repository.scopeExists(input.organizationId, input.teamId))
    )
      throw new NotFoundException(
        input.teamId
          ? "Unit not found in this subsidiary."
          : "Subsidiary not found.",
      );
    if (!this.directory.configured)
      throw new ServiceUnavailableException(NOT_CONFIGURED);
    const groups = new Map(
      (await this.directory.groups()).map((group) => [group.id, group.name]),
    );
    const unknown = input.groupIds.filter((id) => !groups.has(id));
    if (unknown.length > 0)
      throw new BadRequestException("Choose groups that exist in NetBird.");

    await conflictOnUniqueViolation(
      () =>
        this.repository.replaceAssignments(
          input.organizationId,
          input.teamId,
          input.groupIds,
        ),
      "Network access changed at the same time. Try again.",
    );
    await this.audit.record({
      actorId: actor.id,
      detail: `${input.teamId ?? input.organizationId}: ${
        input.groupIds.map((id) => groups.get(id)).join(", ") || "none"
      }`,
      type: "netbird.groups.assigned",
    });
    this.sync.now();
  }
}
