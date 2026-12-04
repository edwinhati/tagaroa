import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  ServiceUnavailableException,
} from "@nestjs/common";
import type {
  HrCompany,
  HrCompanyLink,
  HrPersonRecord,
  HrStatus,
} from "@repo/contracts/hr";
import { IDENTITY_OPERATIONS } from "@repo/contracts/identity";
import {
  linkCompanyBody,
  type LinkCompanyBody,
} from "@repo/contracts/requests/hr";
import { Roles, Session, type UserSession } from "@thallesp/nestjs-better-auth";

import { operatorOf } from "../../auth/session-policy";
import { HR_SYNC, type HrSync } from "../application/ports/hr-sync.port";
import { LinkCompanyUseCase } from "../application/use-cases/link-company.use-case";
import type { Employee } from "../domain/employee";
import {
  EMPLOYEE_LINKS,
  type EmployeeLinkRepository,
} from "../domain/repositories/employee-link.repository";
import {
  EMPLOYEE_SOURCE,
  type EmployeeSource,
} from "../domain/repositories/employee-source.port";
import {
  HR_OPTIONS,
  type HrOptions,
} from "../infrastructure/config/hr.options";

const NOT_CONFIGURED = "Frappe HR is not configured.";

/** The Frappe HR connection as the admin console sees it (ADR 0004, ADR 0005). */
@Controller("hr")
export class HrController {
  constructor(
    private readonly link: LinkCompanyUseCase,
    @Inject(EMPLOYEE_LINKS) private readonly links: EmployeeLinkRepository,
    @Inject(EMPLOYEE_SOURCE) private readonly source: EmployeeSource,
    @Inject(HR_OPTIONS) private readonly options: HrOptions,
    @Inject(HR_SYNC) private readonly sync: HrSync,
  ) {}

  @Get("status")
  @Roles([...IDENTITY_OPERATIONS.operate])
  async status(): Promise<{ data: HrStatus }> {
    return {
      data: {
        configured: this.options !== null,
        ...(await this.links.status()),
      },
    };
  }

  /** Frappe's companies, read live, so a new one can be chosen at once. */
  @Get("companies")
  @Roles([...IDENTITY_OPERATIONS.operate])
  async companies(): Promise<{ data: HrCompany[] }> {
    if (!this.options) throw new ServiceUnavailableException(NOT_CONFIGURED);
    return { data: await this.source.companies() };
  }

  @Get("links")
  @Roles([...IDENTITY_OPERATIONS.operate])
  async companyLinks(): Promise<{ data: HrCompanyLink[] }> {
    const links = await this.links.subsidiaries();
    return {
      data: [...links].map(([company, organizationId]) => ({
        company,
        organizationId,
      })),
    };
  }

  /**
   * The HR record a person's account is linked to, read from Frappe now; null when the
   * account has none. A Frappe that cannot be read still answers with the record's id.
   */
  @Get("people/:userId")
  @Roles([...IDENTITY_OPERATIONS.operate])
  async person(
    @Param("userId") userId: string,
  ): Promise<{ data: HrPersonRecord | null }> {
    if (!this.options) throw new ServiceUnavailableException(NOT_CONFIGURED);
    const employee = await this.links.employeeFor(userId);
    if (!employee) return { data: null };
    let found: Employee | undefined;
    let readable = true;
    try {
      found = await this.source.employee(employee);
    } catch {
      readable = false;
    }
    return {
      data: {
        employee,
        missing: !readable ? "unreadable" : found ? null : "deleted",
        record: found
          ? {
              company: found.company,
              department: found.department,
              displayName: found.displayName,
              relievingDate: found.relievingDate,
              status: found.status,
            }
          : null,
        url: `${this.options.url}/app/employee/${encodeURIComponent(employee)}`,
      },
    };
  }

  /**
   * Start a pass now rather than within the hour. It answers at once: the pass runs in
   * the background, and the status shows how it went. Every account it issues or
   * offboards is audited as from Frappe HR.
   */
  @Post("sync")
  @HttpCode(202)
  @Roles([...IDENTITY_OPERATIONS.superAdmin])
  startPass(): { data: { started: true } } {
    if (!this.options) throw new ServiceUnavailableException(NOT_CONFIGURED);
    this.sync.now();
    return { data: { started: true } };
  }

  @Put("links")
  @Roles([...IDENTITY_OPERATIONS.superAdmin])
  async replace(
    @Body({ schema: linkCompanyBody }) body: LinkCompanyBody,
    @Session() session: UserSession,
  ) {
    if (!this.options) throw new ServiceUnavailableException(NOT_CONFIGURED);
    await this.link.execute(body, operatorOf(session));
    return { data: body };
  }
}
