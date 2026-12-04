import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";

import {
  POSITION_REPOSITORY,
  type PositionRepository,
} from "../domain/repositories/position.repository";
import { ManagePositionUseCase } from "./use-cases/manage-position.use-case";

export const POSITION_SOURCE = Symbol("POSITION_SOURCE");

/** A system of record's position for one person in one subsidiary. */
export interface SourcedPosition {
  userId: string;
  organizationId: string;
  title: string;
  managerUserId: string | null;
  /** Who says so, e.g. `Frappe HR HR-EMP-00001`; the trail shows it as the actor. */
  source: string;
}

/**
 * Positions as another module may set them, on nobody's behalf (ADR 0005). The same
 * rules hold as for an administrator: a manager they refuse (outside the subsidiary,
 * or one that would close a loop) is left out, never the title.
 */
export interface PositionSource {
  /** True when the position changed. Nothing is written or audited when it is already so. */
  set(position: SourcedPosition): Promise<boolean>;
  /**
   * True when the held title or manager is not this one. Writes nothing. A manager
   * `set` would leave out reads as a difference every time.
   */
  differs(position: SourcedPosition): Promise<boolean>;
}

@Injectable()
export class PositionSourceFacade implements PositionSource {
  private readonly logger = new Logger(PositionSourceFacade.name);

  constructor(
    @Inject(POSITION_REPOSITORY)
    private readonly positions: PositionRepository,
    private readonly manage: ManagePositionUseCase,
  ) {}

  private async current(position: SourcedPosition) {
    return (await this.positions.listForUser(position.userId)).find(
      (one) => one.organizationId === position.organizationId,
    );
  }

  async differs(position: SourcedPosition): Promise<boolean> {
    const current = await this.current(position);
    return (
      current?.title !== position.title ||
      current.managerUserId !== position.managerUserId
    );
  }

  async set(position: SourcedPosition): Promise<boolean> {
    const current = await this.current(position);
    const managers = position.managerUserId
      ? [position.managerUserId, null]
      : [null];
    for (const managerUserId of managers) {
      if (
        current?.title === position.title &&
        current.managerUserId === managerUserId
      )
        return false;
      try {
        await this.manage.save({
          actorId: null,
          managerUserId,
          organizationId: position.organizationId,
          source: position.source,
          title: position.title,
          userId: position.userId,
        });
        return true;
      } catch (error) {
        const refused =
          error instanceof BadRequestException ||
          error instanceof NotFoundException;
        if (!refused) throw error;
        if (managerUserId === null) {
          // Not a member of the subsidiary (any more): no position here to set.
          this.logger.log(`${position.source}: ${error.message}`);
          return false;
        }
      }
    }
    return false;
  }
}
