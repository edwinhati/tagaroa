import { randomUUID } from "node:crypto";

import { Inject, Injectable } from "@nestjs/common";
import { isSuspended } from "@repo/contracts/identity";
import { and, eq, isNull } from "drizzle-orm";

import {
  DATABASE,
  type Database,
} from "../../../../../platform/database/database.module";
import {
  member,
  organization,
  team,
  teamMember,
  user,
} from "../../../../auth/infrastructure/persistence/drizzle/schema";
import type {
  AccountLink,
  GroupAssignment,
  Person,
} from "../../../domain/network-access";
import type {
  NetworkAccessRepository,
  SyncStatus,
} from "../../../domain/repositories/network-access.repository";
import { accountLink, groupAssignment, syncStatus } from "./schema";

@Injectable()
export class DrizzleNetworkAccessRepository implements NetworkAccessRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  assignments(): Promise<GroupAssignment[]> {
    return this.database
      .select({
        groupId: groupAssignment.groupId,
        organizationId: groupAssignment.organizationId,
        teamId: groupAssignment.teamId,
      })
      .from(groupAssignment);
  }

  async replaceAssignments(
    organizationId: string,
    teamId: string | null,
    groupIds: string[],
  ): Promise<void> {
    await this.database.transaction(async (tx) => {
      // Two replaces take turns: each deletes only the rows it can see, so run side
      // by side the scope would end up with both choices.
      await tx
        .select({ id: organization.id })
        .from(organization)
        .where(eq(organization.id, organizationId))
        .for("no key update");
      await tx
        .delete(groupAssignment)
        .where(
          and(
            eq(groupAssignment.organizationId, organizationId),
            teamId === null
              ? isNull(groupAssignment.teamId)
              : eq(groupAssignment.teamId, teamId),
          ),
        );
      if (groupIds.length > 0)
        await tx.insert(groupAssignment).values(
          [...new Set(groupIds)].map((groupId) => ({
            groupId,
            id: randomUUID(),
            organizationId,
            teamId,
          })),
        );
    });
  }

  async scopeExists(
    organizationId: string,
    teamId: string | null,
  ): Promise<boolean> {
    const rows =
      teamId === null
        ? await this.database
            .select({ id: organization.id })
            .from(organization)
            .where(eq(organization.id, organizationId))
        : await this.database
            .select({ id: team.id })
            .from(team)
            .where(
              and(eq(team.id, teamId), eq(team.organizationId, organizationId)),
            );
    return rows.length > 0;
  }

  links(): Promise<AccountLink[]> {
    return this.database
      .select({
        blocked: accountLink.blocked,
        granted: accountLink.granted,
        netbirdUserId: accountLink.netbirdUserId,
        userId: accountLink.userId,
      })
      .from(accountLink);
  }

  async saveLinks(links: AccountLink[]): Promise<void> {
    for (const link of links)
      await this.database
        .insert(accountLink)
        .values(link)
        .onConflictDoUpdate({
          set: { blocked: link.blocked, granted: link.granted },
          target: accountLink.netbirdUserId,
        });
  }

  async people(): Promise<Person[]> {
    const [people, memberships, units] = await Promise.all([
      this.database
        .select({
          banExpires: user.banExpires,
          banned: user.banned,
          email: user.email,
          emailVerified: user.emailVerified,
          id: user.id,
        })
        .from(user),
      this.database
        .select({
          organizationId: member.organizationId,
          userId: member.userId,
        })
        .from(member),
      this.database
        .select({ teamId: teamMember.teamId, userId: teamMember.userId })
        .from(teamMember),
    ]);
    // One pass over the memberships: the sync job reads everyone each minute, and
    // scanning them again for each person grows with the square of the company.
    const read = new Map<string, Person>(
      people.map((person) => [
        person.id,
        {
          email: person.email,
          emailVerified: person.emailVerified,
          id: person.id,
          organizationIds: [],
          suspended: isSuspended(person),
          teamIds: [],
        },
      ]),
    );
    for (const row of memberships)
      read.get(row.userId)?.organizationIds.push(row.organizationId);
    for (const row of units) read.get(row.userId)?.teamIds.push(row.teamId);
    return [...read.values()];
  }

  async parents(): Promise<Map<string, string | null>> {
    const rows = await this.database
      .select({ id: team.id, parent: team.parentTeamId })
      .from(team);
    return new Map(rows.map((row) => [row.id, row.parent]));
  }

  async status(): Promise<SyncStatus> {
    const [row] = await this.database.select().from(syncStatus);
    return {
      failedAt: row?.failedAt ?? null,
      failure: row?.failure ?? null,
      succeededAt: row?.succeededAt ?? null,
    };
  }

  async recordPass(failure: string | null): Promise<void> {
    const now = new Date();
    const set = failure
      ? { failedAt: now, failure }
      : { failure: null, succeededAt: now };
    await this.database
      .insert(syncStatus)
      .values({ id: 1, ...set })
      .onConflictDoUpdate({ set, target: syncStatus.id });
  }
}
