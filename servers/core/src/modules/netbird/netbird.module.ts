import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import type { AppEnv } from "../../platform/config/env";
import { AuditModule } from "../audit/audit.module";
import { NetworkAccessQueries } from "./application/network-access.queries";
import { NETWORK_SYNC } from "./application/ports/network-sync.port";
import { AssignGroupsUseCase } from "./application/use-cases/assign-groups.use-case";
import { SyncNetworkAccessUseCase } from "./application/use-cases/sync-network-access.use-case";
import {
  NETWORK_DIRECTORY,
  type NetworkDirectory,
} from "./domain/network-directory.port";
import { NETWORK_ACCESS } from "./domain/repositories/network-access.repository";
import {
  NETBIRD_OPTIONS,
  type NetBirdConfig,
} from "./infrastructure/config/netbird.options";
import { netbirdDirectory } from "./infrastructure/netbird/netbird";
import { DrizzleNetworkAccessRepository } from "./infrastructure/persistence/drizzle/drizzle-network-access.repository";
import { NetworkAccessJob } from "./infrastructure/scheduling/network-access.job";
import { NetBirdController } from "./presentation/netbird.controller";

const unconfigured: NetworkDirectory = {
  configured: false,
  groups: () => Promise.reject(new Error("NetBird is not configured")),
  users: () => Promise.reject(new Error("NetBird is not configured")),
  update: () => Promise.reject(new Error("NetBird is not configured")),
};

/**
 * Subsidiaries and units → NetBird group membership, and suspension → a NetBird
 * block (ADR 0006). Inert until both `NETBIRD_*` settings are set. Exports nothing.
 */
@Module({
  controllers: [NetBirdController],
  imports: [AuditModule],
  providers: [
    AssignGroupsUseCase,
    SyncNetworkAccessUseCase,
    NetworkAccessJob,
    NetworkAccessQueries,
    { provide: NETWORK_SYNC, useExisting: NetworkAccessJob },
    { provide: NETWORK_ACCESS, useClass: DrizzleNetworkAccessRepository },
    {
      inject: [ConfigService],
      provide: NETBIRD_OPTIONS,
      useFactory: (config: ConfigService<AppEnv, true>): NetBirdConfig => {
        const url = config.get("NETBIRD_URL", { infer: true });
        return url
          ? { token: config.get("NETBIRD_API_TOKEN", { infer: true })!, url }
          : null;
      },
    },
    {
      inject: [NETBIRD_OPTIONS],
      provide: NETWORK_DIRECTORY,
      useFactory: (options: NetBirdConfig): NetworkDirectory =>
        options ? netbirdDirectory(options) : unconfigured,
    },
  ],
})
export class NetBirdModule {}
