import { Inject, Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";

import {
  DATABASE,
  type Database,
} from "../../../../platform/database/database.module";
import { IntervalJob } from "../../../../platform/scheduling/interval-job";
import type { NetworkSync } from "../../application/ports/network-sync.port";
import { SyncNetworkAccessUseCase } from "../../application/use-cases/sync-network-access.use-case";
import { NETBIRD_OPTIONS, type NetBirdConfig } from "../config/netbird.options";

/**
 * Every minute, so a suspension or a move reaches NetBird within one (ADR 0006).
 * A pass is a few reads and a write only for users that changed.
 */
// ponytail: polling rather than events from auth; push on change if a minute is too slow.
const SYNC_MS = 60_000;

/** Any constant no other advisory lock in this database uses. */
export const NETWORK_ACCESS_LOCK = 4_701_260_002;

/** Once at startup, then every minute; off while NetBird is unconfigured. One replica at a time. */
@Injectable()
export class NetworkAccessJob extends IntervalJob implements NetworkSync {
  protected readonly failure = "NetBird sync failed; see the admin console";

  constructor(
    private readonly sync: SyncNetworkAccessUseCase,
    @Inject(DATABASE) private readonly database: Database,
    @Inject(NETBIRD_OPTIONS) private readonly options: NetBirdConfig,
  ) {
    super();
  }

  /** After the pass under way, if any: that one may have read the old assignments. */
  now(): void {
    void this.idle().then(() => this.tick());
  }

  protected schedule() {
    return this.options ? { atStartup: true, everyMs: SYNC_MS } : null;
  }

  protected run(): Promise<void> {
    return this.database.transaction(async (tx) => {
      const [row] = await tx.execute<{ locked: boolean }>(
        sql`select pg_try_advisory_xact_lock(${NETWORK_ACCESS_LOCK}) as locked`,
      );
      if (row?.locked) await this.sync.execute();
    });
  }
}
