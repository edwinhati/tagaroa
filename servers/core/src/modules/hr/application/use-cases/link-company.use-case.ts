import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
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
  EMPLOYEE_LINKS,
  type EmployeeLinkRepository,
} from "../../domain/repositories/employee-link.repository";
import {
  EMPLOYEE_SOURCE,
  type EmployeeSource,
} from "../../domain/repositories/employee-source.port";
import { HR_SYNC, type HrSync } from "../ports/hr-sync.port";

const FRESH =
  "Sign in again before changing which company a subsidiary syncs from.";

/**
 * A super-admin sets the Frappe Company a subsidiary is synced from (ADR 0005), or none.
 * Only a company Frappe has can be chosen, and one company syncs into one subsidiary.
 * A pass starts at once, so its departments become units and its people are placed.
 */
@Injectable()
export class LinkCompanyUseCase {
  constructor(
    @Inject(EMPLOYEE_SOURCE) private readonly source: EmployeeSource,
    @Inject(EMPLOYEE_LINKS) private readonly links: EmployeeLinkRepository,
    @Inject(AUDIT_TRAIL) private readonly audit: AuditTrail,
    @Inject(HR_SYNC) private readonly sync: HrSync,
  ) {}

  async execute(
    input: { organizationId: string; company: string | null },
    actor: Operator,
  ): Promise<void> {
    requireOwnSession(actor);
    requireFresh(actor, FRESH);
    if (!(await this.links.organizationExists(input.organizationId)))
      throw new NotFoundException("Subsidiary not found.");

    let label = "none";
    if (input.company) {
      const company = (await this.source.companies()).find(
        (candidate) => candidate.name === input.company,
      );
      if (!company)
        throw new BadRequestException(
          "Choose a company that exists in Frappe HR.",
        );
      const syncedInto = (await this.links.subsidiaries()).get(company.name);
      if (syncedInto && syncedInto !== input.organizationId)
        throw new ConflictException(
          "That company already syncs into another subsidiary. Unlink it there first.",
        );
      label = company.displayName;
    }

    // The checks above can lose a race: two links of one company, or of one
    // subsidiary, at once. The unique indexes then refuse the second write.
    await conflictOnUniqueViolation(
      () => this.links.linkCompany(input.organizationId, input.company),
      "This subsidiary's or company's link changed at the same time. Reload and try again.",
    );
    await this.audit.record({
      actorId: actor.id,
      detail: `${input.organizationId}: ${label}`,
      type: "hr.company.linked",
    });
    this.sync.now();
  }
}
