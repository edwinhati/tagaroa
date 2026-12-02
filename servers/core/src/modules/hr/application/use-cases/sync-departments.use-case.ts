import { Inject, Injectable, Logger } from "@nestjs/common";

import {
  ORG_STRUCTURE,
  type OrgStructure,
} from "../../../auth/org-structure.facade";
import {
  EMPLOYEE_LINKS,
  type EmployeeLinkRepository,
} from "../../domain/repositories/employee-link.repository";
import {
  EMPLOYEE_SOURCE,
  type EmployeeSource,
} from "../../domain/repositories/employee-source.port";

const SOURCE = "Frappe HR";

/**
 * Frappe's Department tree → units (ADR 0005), for synced companies only. Every
 * department first gets a unit, then each takes its name and parent, so the order
 * Frappe lists them in does not matter. A parent that is not synced (Frappe's root
 * "All Departments") leaves the unit at the top. A unit is never deleted here: that
 * would drop its members. One bad department is logged and skipped.
 */
@Injectable()
export class SyncDepartmentsUseCase {
  private readonly logger = new Logger(SyncDepartmentsUseCase.name);

  constructor(
    @Inject(EMPLOYEE_SOURCE) private readonly source: EmployeeSource,
    @Inject(EMPLOYEE_LINKS) private readonly links: EmployeeLinkRepository,
    @Inject(ORG_STRUCTURE) private readonly org: OrgStructure,
  ) {}

  async execute(): Promise<void> {
    const subsidiaries = await this.links.subsidiaries();
    if (subsidiaries.size === 0) return;
    const departments = (await this.source.departments()).flatMap(
      (department) => {
        const organizationId =
          department.company && subsidiaries.get(department.company);
        return organizationId ? [{ ...department, organizationId }] : [];
      },
    );

    const units = new Map<string, string>();
    for (const department of departments) {
      try {
        let id = await this.links.unitFor(department.name);
        if (!id) {
          id = await this.org.saveUnit({
            id: null,
            name: department.displayName,
            organizationId: department.organizationId,
            parentId: null,
            source: `${SOURCE} ${department.name}`,
          });
          await this.links.linkUnit(department.name, id);
        }
        units.set(department.name, id);
      } catch (error) {
        this.skip(department.name, error);
      }
    }
    for (const department of departments) {
      const id = units.get(department.name);
      if (!id) continue;
      await this.org
        .saveUnit({
          id,
          name: department.displayName,
          organizationId: department.organizationId,
          parentId: (department.parent && units.get(department.parent)) || null,
          source: `${SOURCE} ${department.name}`,
        })
        .catch((error: unknown) => this.skip(department.name, error));
    }
  }

  private skip(department: string, error: unknown): void {
    this.logger.warn(
      `${department}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
