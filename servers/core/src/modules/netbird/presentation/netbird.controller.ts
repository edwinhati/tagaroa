import { Body, Controller, Get, Param, Put } from "@nestjs/common";
import { IDENTITY_OPERATIONS } from "@repo/contracts/identity";
import {
  assignGroupsBody,
  type AssignGroupsBody,
} from "@repo/contracts/requests/netbird";
import { Roles, Session, type UserSession } from "@thallesp/nestjs-better-auth";

import { operatorOf } from "../../auth/session-policy";
import { NetworkAccessQueries } from "../application/network-access.queries";
import { AssignGroupsUseCase } from "../application/use-cases/assign-groups.use-case";

/** Network access (ADR 0006): NetBird groups given by subsidiaries and units. */
@Controller("netbird")
export class NetBirdController {
  constructor(
    private readonly assign: AssignGroupsUseCase,
    private readonly queries: NetworkAccessQueries,
  ) {}

  @Get("status")
  @Roles([...IDENTITY_OPERATIONS.operate])
  async status() {
    return { data: await this.queries.status() };
  }

  @Get("groups")
  @Roles([...IDENTITY_OPERATIONS.operate])
  async groups() {
    return { data: await this.queries.groups() };
  }

  @Get("assignments")
  @Roles([...IDENTITY_OPERATIONS.operate])
  async assignments() {
    return { data: await this.queries.assignments() };
  }

  @Get("people/:userId")
  @Roles([...IDENTITY_OPERATIONS.operate])
  async person(@Param("userId") userId: string) {
    return { data: await this.queries.person(userId) };
  }

  @Put("assignments")
  @Roles([...IDENTITY_OPERATIONS.superAdmin])
  async replace(
    @Body({ schema: assignGroupsBody }) body: AssignGroupsBody,
    @Session() session: UserSession,
  ) {
    await this.assign.execute(body, operatorOf(session));
    return { data: body };
  }
}
