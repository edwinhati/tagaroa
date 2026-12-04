import { Inject, Injectable } from "@nestjs/common";
import { and, eq } from "drizzle-orm";

import {
  DATABASE,
  type Database,
} from "../../../../../platform/database/database.module";
import {
  organization,
  team,
} from "../../../../auth/infrastructure/persistence/drizzle/schema";
import type { Placement } from "../../../domain/employee";
import type {
  EmployeeLinkRepository,
  SyncStatus,
} from "../../../domain/repositories/employee-link.repository";
import {
  companySubsidiary,
  departmentUnit,
  employeeAccount,
  hrSyncStatus,
} from "./schema";

@Injectable()
export class DrizzleEmployeeLinkRepository implements EmployeeLinkRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async accountFor(employee: string): Promise<string | null> {
    const [row] = await this.database
      .select({ userId: employeeAccount.userId })
      .from(employeeAccount)
      .where(eq(employeeAccount.employee, employee));
    return row?.userId ?? null;
  }

  async employeeFor(accountId: string): Promise<string | null> {
    const [row] = await this.database
      .select({ employee: employeeAccount.employee })
      .from(employeeAccount)
      .where(eq(employeeAccount.userId, accountId));
    return row?.employee ?? null;
  }

  async link(employee: string, accountId: string): Promise<void> {
    await this.database
      .insert(employeeAccount)
      .values({ employee, userId: accountId });
  }

  async placement(employee: string): Promise<Placement | null> {
    const [row] = await this.database
      .select({
        organizationId: employeeAccount.organizationId,
        teamId: employeeAccount.teamId,
      })
      .from(employeeAccount)
      .where(eq(employeeAccount.employee, employee));
    return row?.organizationId
      ? { organizationId: row.organizationId, teamId: row.teamId }
      : null;
  }

  async setPlacement(
    employee: string,
    placement: Placement | null,
  ): Promise<void> {
    await this.database
      .update(employeeAccount)
      .set(placement ?? { organizationId: null, teamId: null })
      .where(eq(employeeAccount.employee, employee));
  }

  async subsidiaries(): Promise<Map<string, string>> {
    const rows = await this.database.select().from(companySubsidiary);
    return new Map(rows.map((row) => [row.company, row.organizationId]));
  }

  async unitFor(
    department: string,
    organizationId: string,
  ): Promise<string | null> {
    const [row] = await this.database
      .select({ teamId: departmentUnit.teamId })
      .from(departmentUnit)
      .innerJoin(team, eq(team.id, departmentUnit.teamId))
      .where(
        and(
          eq(departmentUnit.department, department),
          eq(team.organizationId, organizationId),
        ),
      );
    return row?.teamId ?? null;
  }

  async linkUnit(department: string, teamId: string): Promise<void> {
    await this.database
      .insert(departmentUnit)
      .values({ department, teamId })
      .onConflictDoUpdate({
        set: { teamId },
        target: departmentUnit.department,
      });
  }

  async organizationExists(organizationId: string): Promise<boolean> {
    const rows = await this.database
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, organizationId));
    return rows.length > 0;
  }

  async linkCompany(
    organizationId: string,
    company: string | null,
  ): Promise<void> {
    await this.database.transaction(async (tx) => {
      await tx
        .delete(companySubsidiary)
        .where(eq(companySubsidiary.organizationId, organizationId));
      if (company)
        await tx.insert(companySubsidiary).values({ company, organizationId });
    });
  }

  async status(): Promise<SyncStatus> {
    const [row] = await this.database.select().from(hrSyncStatus);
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
      .insert(hrSyncStatus)
      .values({ id: 1, ...set })
      .onConflictDoUpdate({ set, target: hrSyncStatus.id });
  }
}
