import {
  Body,
  Controller,
  Get,
  Inject,
  Put,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { HrCompany, HrCompanyLink, HrStatus } from "@repo/contracts/hr";
import { IDENTITY_OPERATIONS } from "@repo/contracts/identity";
import {
  linkCompanyBody,
  type LinkCompanyBody,
} from "@repo/contracts/requests/hr";
import { Roles, Session, type UserSession } from "@thallesp/nestjs-better-auth";

import { operatorOf } from "../../auth/session-policy";
import { LinkCompanyUseCase } from "../application/use-cases/link-company.use-case";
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
