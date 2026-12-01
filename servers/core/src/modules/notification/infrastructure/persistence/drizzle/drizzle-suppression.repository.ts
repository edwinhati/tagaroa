import { Inject, Injectable } from "@nestjs/common";
import type { NotificationChannel } from "@repo/contracts/notifications";
import { and, eq, inArray, sql } from "drizzle-orm";

import { DATABASE } from "../../../../../platform/database/database.module";
import { QueuedMessage } from "../../../domain/entities/queued-message.entity";
import type { Suppression } from "../../../domain/entities/suppression.entity";
import type { SuppressionRepository } from "../../../domain/repositories/suppression.repository";
import type { Executor } from "./notification.executor";
import { suppressionMapper } from "./notification.mappers";
import { notificationSuppression } from "./schema";

// Matched case-blind, as QueuedMessage.suppressionKey keys them.
// ponytail: lower() skips the destination index, add an expression index if the list grows large.
const folded = sql<string>`lower(${notificationSuppression.destination})`;

@Injectable()
export class DrizzleSuppressionRepository implements SuppressionRepository {
  constructor(@Inject(DATABASE) private readonly executor: Executor) {}

  async reasonFor(
    channel: NotificationChannel,
    destination: string,
  ): Promise<string | undefined> {
    const [row] = await this.executor
      .select({ reason: notificationSuppression.reason })
      .from(notificationSuppression)
      .where(
        and(
          eq(notificationSuppression.channel, channel),
          eq(folded, destination.toLowerCase()),
        ),
      )
      .limit(1);

    return row?.reason;
  }

  /**
   * Matched on destination alone and keyed by channel afterwards: one query
   * serves a batch that spans all three, and the caller compares against the
   * key its own message carries.
   */
  async keysAmong(destinations: readonly string[]): Promise<Set<string>> {
    if (destinations.length === 0) return new Set();

    const rows = await this.executor
      .select({
        channel: notificationSuppression.channel,
        destination: notificationSuppression.destination,
      })
      .from(notificationSuppression)
      .where(
        inArray(
          folded,
          destinations.map((destination) => destination.toLowerCase()),
        ),
      );

    return new Set(
      rows.map((row) =>
        QueuedMessage.suppressionKey(row.channel, row.destination),
      ),
    );
  }

  async add(suppression: Suppression): Promise<void> {
    // Nothing to update on a repeat: the first refusal is the one that counts.
    // Stored folded, so the unique index sees every spelling as one row and
    // lifting it lifts them all.
    await this.executor
      .insert(notificationSuppression)
      .values({
        ...suppressionMapper.toPersistence(suppression),
        destination: suppression.destination.toLowerCase(),
      })
      .onConflictDoNothing();
  }

  async lift(id: string): Promise<NotificationChannel | undefined> {
    const [lifted] = await this.executor
      .delete(notificationSuppression)
      .where(eq(notificationSuppression.id, id))
      .returning({ channel: notificationSuppression.channel });

    return lifted?.channel;
  }
}
