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
        let id = await this.links.unitFor(
          department.name,
          department.organizationId,
        );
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
    // Parents before children: a unit is refused a parent that still sits below it, as
    // when Frappe turns a branch upside down.
    const byName = new Map(departments.map((each) => [each.name, each]));
    const saved = new Set<string>();
    const save = async (department: (typeof departments)[number]) => {
      if (saved.has(department.name)) return;
      saved.add(department.name);
      const parent = department.parent ? byName.get(department.parent) : null;
      if (parent) await save(parent);
      const id = units.get(department.name);
      // A synced parent whose unit failed above must not push this one to the top.
      if (!id || (parent && !units.has(parent.name))) return;
      await this.org
        .saveUnit({
          id,
          name: department.displayName,
          organizationId: department.organizationId,
          parentId: (parent && units.get(parent.name)) || null,
          source: `${SOURCE} ${department.name}`,
        })
        .catch((error: unknown) => this.skip(department.name, error));
    };
    for (const department of departments) await save(department);
  }

  private skip(department: string, error: unknown): void {
    this.logger.warn(
      `${department}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
