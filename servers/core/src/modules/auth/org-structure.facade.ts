import { randomUUID } from "node:crypto";

import { Inject, Injectable } from "@nestjs/common";
import { AuthService } from "@thallesp/nestjs-better-auth";
import { type AuthContext } from "better-auth";
import { getOrgAdapter } from "better-auth/plugins/organization";
import { and, eq } from "drizzle-orm";

import {
  DATABASE,
  type Database,
} from "../../platform/database/database.module";
import {
  AUDIT_TRAIL,
  type AuditTrail,
} from "../audit/application/audit.facade";
import type { Auth } from "./auth";
import { team } from "./infrastructure/persistence/drizzle/schema";
import { unitLineage } from "./infrastructure/persistence/drizzle/unit-lineage";

export const ORG_STRUCTURE = Symbol("ORG_STRUCTURE");

/** Where a system of record puts a person: one subsidiary, and one of its units or none. */
export interface Placement {
  organizationId: string;
  teamId: string | null;
}

/**
 * Subsidiaries and units as another module may drive them, on nobody's behalf
 * (ADR 0005). Every act is audited with no actor and the stated source.
 */
export interface OrgStructure {
  /**
   * Create the unit, or rename and re-parent it if either differs; returns its id. A new unit is a
   * `department` until an administrator relabels it. Throws on a parent from another
   * subsidiary, or one that would close a loop.
   */
  saveUnit(unit: {
    id: string | null;
    name: string;
    organizationId: string;
    parentId: string | null;
    source: string;
  }): Promise<string>;
  /**
   * Move a person from `from` to `to`. Only `from` is left: on a change of subsidiary,
   * the old subsidiary and every unit in it; otherwise just the old unit. Memberships
   * added by hand elsewhere stay. Leaving revokes the grants on what was left, and
   * coming back does not restore them. Throws before leaving anything if `to`'s unit
   * is not in its subsidiary.
   */
  place(
    userId: string,
    to: Placement,
    from: Placement | null,
    source: string,
  ): Promise<void>;
}

@Injectable()
export class OrgStructureFacade implements OrgStructure {
  constructor(
    private readonly auth: AuthService<Auth>,
    @Inject(DATABASE) private readonly database: Database,
    @Inject(AUDIT_TRAIL) private readonly audit: AuditTrail,
  ) {}

  async saveUnit(unit: {
    id: string | null;
    name: string;
    organizationId: string;
    parentId: string | null;
    source: string;
  }): Promise<string> {
    if (unit.parentId) {
      const [parent] = await this.database
        .select({ organizationId: team.organizationId })
        .from(team)
        .where(eq(team.id, unit.parentId));
      if (parent?.organizationId !== unit.organizationId)
        throw new Error(`Parent ${unit.parentId} is not in this subsidiary`);
      if (
        unit.id &&
        (await unitLineage(this.database, unit.parentId)).includes(unit.id)
      )
        throw new Error(`Parent ${unit.parentId} sits below ${unit.id}`);
    }
    if (unit.id) {
      const [current] = await this.database
        .select({ name: team.name, parentId: team.parentTeamId })
        .from(team)
        .where(
          and(
            eq(team.id, unit.id),
            eq(team.organizationId, unit.organizationId),
          ),
        );
      if (!current)
        throw new Error(`Unit ${unit.id} is not in this subsidiary`);
      if (current.name === unit.name && current.parentId === unit.parentId)
        return unit.id;
      await this.database
        .update(team)
        .set({ name: unit.name, parentTeamId: unit.parentId })
        .where(eq(team.id, unit.id));
      await this.audit.record({
        actorId: null,
        detail: `${unit.id} from ${unit.source}`,
        type: "team.updated",
      });
      return unit.id;
    }
    const id = randomUUID();
    await this.database.insert(team).values({
      createdAt: new Date(),
      id,
      kind: "department",
      name: unit.name,
      organizationId: unit.organizationId,
      parentTeamId: unit.parentId,
    });
    await this.audit.record({
      actorId: null,
      detail: `${id} from ${unit.source}`,
      type: "team.created",
    });
    return id;
  }

  async place(
    userId: string,
    to: Placement,
    from: Placement | null,
    source: string,
  ): Promise<void> {
    // The adapter is typed for the default options; ours only narrow them.
    // `deleteMember` drops unit memberships only when told teams are on.
    const org = getOrgAdapter(
      (await this.auth.instance.$context) as unknown as AuthContext,
      { teams: { enabled: true } },
    );
    if (
      to.teamId &&
      !(await org.findTeamById({
        organizationId: to.organizationId,
        teamId: to.teamId,
      }))
    )
      throw new Error(`Unit ${to.teamId} is not in this subsidiary`);
    const record = (type: string, detail: string) =>
      this.audit.record({
        actorId: null,
        detail: `${detail} from ${source}`,
        targetUserId: userId,
        type,
      });

    if (from && from.organizationId !== to.organizationId) {
      const left = await org.findMemberByOrgId({
        organizationId: from.organizationId,
        userId,
      });
      if (left) {
        // Better Auth also drops the person from every unit of that subsidiary.
        await org.deleteMember({
          memberId: left.id,
          organizationId: from.organizationId,
          userId,
        });
        await record("user.subsidiary.removed", from.organizationId);
      }
    } else if (
      from?.teamId &&
      from.teamId !== to.teamId &&
      (await org.findTeamMember({ teamId: from.teamId, userId }))
    ) {
      await org.removeTeamMember({ teamId: from.teamId, userId });
      await record("user.team.removed", from.teamId);
    }

    if (
      !(await org.findMemberByOrgId({
        organizationId: to.organizationId,
        userId,
      }))
    ) {
      await org.createMember({
        organizationId: to.organizationId,
        role: "member",
        userId,
      });
      await record("user.subsidiary.added", to.organizationId);
    }
    if (
      to.teamId &&
      !(await org.findTeamMember({ teamId: to.teamId, userId }))
    ) {
      await org.findOrCreateTeamMember({ teamId: to.teamId, userId });
      await record("user.team.added", to.teamId);
    }
  }
}
