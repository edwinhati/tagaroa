import { Inject, Injectable } from "@nestjs/common";
import { eq } from "drizzle-orm";

import {
  DATABASE,
  type Database,
} from "../../../../../platform/database/database.module";
import type { Placement } from "../../../domain/employee";
import type { EmployeeLinkRepository } from "../../../domain/repositories/employee-link.repository";
import { companySubsidiary, departmentUnit, employeeAccount } from "./schema";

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

  async unitFor(department: string): Promise<string | null> {
    const [row] = await this.database
      .select({ teamId: departmentUnit.teamId })
      .from(departmentUnit)
      .where(eq(departmentUnit.department, department));
    return row?.teamId ?? null;
  }

  async linkUnit(department: string, teamId: string): Promise<void> {
    await this.database.insert(departmentUnit).values({ department, teamId });
  }
}
