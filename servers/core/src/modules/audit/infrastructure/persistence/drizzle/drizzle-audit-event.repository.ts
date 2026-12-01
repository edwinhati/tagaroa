import { Inject, Injectable } from "@nestjs/common";
import { desc } from "drizzle-orm";

import {
  DATABASE,
  type Database,
} from "../../../../../platform/database/database.module";
import type { AuditEvent } from "../../../domain/entities/audit-event.entity";
import type { AuditEventRepository } from "../../../domain/repositories/audit-event.repository";
import { auditEventMapper } from "./audit-event.mapper";
import { authAuditEvent } from "./schema";

/** The only place in the module that knows the trail is a Postgres table. */
@Injectable()
export class DrizzleAuditEventRepository implements AuditEventRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async append(event: AuditEvent): Promise<void> {
    await this.database
      .insert(authAuditEvent)
      .values(auditEventMapper.toPersistence(event));
  }

  async listNewestFirst(limit: number): Promise<AuditEvent[]> {
    const rows = await this.database
      .select()
      .from(authAuditEvent)
      // The id breaks ties: events recorded in the same millisecond would
      // otherwise trade places between the dashboard's fresh read per page.
      .orderBy(desc(authAuditEvent.createdAt), desc(authAuditEvent.id))
      .limit(limit);

    return rows.map(auditEventMapper.toDomain);
  }
}
