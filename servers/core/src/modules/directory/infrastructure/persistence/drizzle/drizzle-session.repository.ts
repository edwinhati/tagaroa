import { Inject, Injectable } from "@nestjs/common";
import { and, count, desc, gt, isNull, max } from "drizzle-orm";

import {
  DATABASE,
  type Database,
} from "../../../../../platform/database/database.module";
import { session } from "../../../../auth/infrastructure/persistence/drizzle/schema";
import type {
  PersonActivity,
  SessionRepository,
} from "../../../domain/repositories/session.repository";
import type { SignIn } from "../../../domain/services/timeline.service";

/** An operator's impersonation is a session of the person, but not their act. */
const theirOwn = isNull(session.impersonatedBy);

@Injectable()
export class DrizzleSessionRepository implements SessionRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async activityAt(now: Date): Promise<PersonActivity[]> {
    return this.database
      .select({
        activeSessions: count(),
        lastActiveAt: max(session.updatedAt),
        userId: session.userId,
      })
      .from(session)
      .where(and(gt(session.expiresAt, now), theirOwn))
      .groupBy(session.userId);
  }

  async listSignIns(limit: number): Promise<SignIn[]> {
    // The id breaks ties: the dashboard pages the timeline these feed one fresh
    // read at a time, and sign-ins in one millisecond could trade places.
    return this.database
      .select({
        at: session.createdAt,
        id: session.id,
        ipAddress: session.ipAddress,
        userId: session.userId,
      })
      .from(session)
      .where(theirOwn)
      .orderBy(desc(session.createdAt), desc(session.id))
      .limit(limit);
  }
}
