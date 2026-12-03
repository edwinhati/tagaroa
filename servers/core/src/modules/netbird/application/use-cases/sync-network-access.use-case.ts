import { Inject, Injectable, Logger } from "@nestjs/common";

import {
  AUDIT_TRAIL,
  type AuditTrail,
} from "../../../audit/application/audit.facade";
import { planNetworkAccess } from "../../domain/network-access";
import {
  NETWORK_DIRECTORY,
  type NetworkDirectory,
} from "../../domain/network-directory.port";
import {
  NETWORK_ACCESS,
  type NetworkAccessRepository,
} from "../../domain/repositories/network-access.repository";

/**
 * What the admin console shows for a failed pass. Only NetBird's own sentences are
 * kept: a database error can echo the rows it was handling.
 */
const failure = (error: unknown): string => {
  if (error instanceof Error && error.name === "TimeoutError")
    return "NetBird did not answer in time.";
  if (error instanceof Error && error.message.startsWith("NetBird"))
    return error.message;
  return "The pass failed inside Tagaroa.";
};

/**
 * One pass of ADR 0006: link new NetBird users, then set every linked user's managed
 * groups and block. NetBird is read in full first, so a failed read changes nothing.
 * A user NetBird refuses to update is skipped and the pass then fails, which the
 * admin console shows; the rest are still updated.
 */
@Injectable()
export class SyncNetworkAccessUseCase {
  private readonly logger = new Logger(SyncNetworkAccessUseCase.name);

  constructor(
    @Inject(NETWORK_DIRECTORY) private readonly directory: NetworkDirectory,
    @Inject(NETWORK_ACCESS)
    private readonly repository: NetworkAccessRepository,
    @Inject(AUDIT_TRAIL) private readonly audit: AuditTrail,
  ) {}

  async execute(): Promise<void> {
    try {
      await this.pass();
      await this.repository.recordPass(null);
    } catch (error) {
      await this.repository.recordPass(failure(error));
      throw error;
    }
  }

  private async pass(): Promise<void> {
    const [groups, users] = await Promise.all([
      this.directory.groups(),
      this.directory.users(),
    ]);
    const [assignments, links, people, parents] = await Promise.all([
      this.repository.assignments(),
      this.repository.links(),
      this.repository.people(),
      this.repository.parents(),
    ]);
    const plan = planNetworkAccess({
      assignments,
      groups,
      links,
      parents,
      people,
      users,
    });

    await this.repository.saveLinks(plan.links);
    const known = new Set(links.map((link) => link.netbirdUserId));
    for (const link of plan.links.filter(
      (link) => !known.has(link.netbirdUserId),
    ))
      await this.audit.record({
        actorId: null,
        detail: `NetBird user ${link.netbirdUserId}`,
        targetUserId: link.userId ?? undefined,
        type: "netbird.account.linked",
      });

    const name = new Map(groups.map((group) => [group.id, group.name]));
    let refused = 0;
    for (const { after, before, grants, lifted, userId } of plan.changes) {
      try {
        await this.directory.update(after);
      } catch (error) {
        refused += 1;
        this.logger.warn(
          `NetBird user ${before.id} (${userId ?? "deleted account"}): ${error instanceof Error ? error.message : String(error)}`,
        );
        continue;
      }
      const added = after.groups.filter((id) => !before.groups.includes(id));
      const removed = before.groups.filter((id) => !after.groups.includes(id));
      // The why: which subsidiary or unit gives each added group.
      const via = (id: string) =>
        grants
          .filter((grant) => grant.groupId === id)
          .map((grant) =>
            grant.teamId
              ? `unit ${grant.teamId}`
              : `subsidiary ${grant.organizationId}`,
          )
          .join(", ");
      const why = userId === null ? "account deleted" : "suspended";
      await this.audit.record({
        actorId: null,
        detail: [
          // A person may have several NetBird users: always say which one.
          `NetBird user ${before.id}:`,
          ...added.map((id) => `+${name.get(id) ?? id} (via ${via(id)})`),
          ...removed.map(
            (id) =>
              `-${name.get(id) ?? id} (${userId === null ? why : "no longer reached"})`,
          ),
          ...(after.blocked === before.blocked
            ? []
            : [after.blocked ? `blocked (${why})` : "unblocked (restored)"]),
        ].join(" "),
        targetUserId: userId ?? undefined,
        type: "netbird.user.updated",
      });
      if (lifted) await this.repository.saveLinks([lifted]);
    }
    if (refused > 0)
      throw new Error(
        `NetBird refused to update ${refused === 1 ? "1 user" : `${refused} users`}.`,
      );
  }
}
