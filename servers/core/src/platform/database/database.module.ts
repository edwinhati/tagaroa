import type { DynamicModule } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DrizzleModule, getDrizzleToken } from "@nestjs/drizzle";
import { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";

import type { AppEnv } from "../config/env";

export const DATABASE = getDrizzleToken();

type DatabaseSchema = Record<string, unknown>;

/**
 * The columns are `timestamp` without a zone, and Drizzle writes and reads a
 * `Date` in them as UTC. A `now()` default writes the session's wall clock, so
 * the session is held to UTC: on a server set to Asia/Jakarta a queued message
 * would otherwise wait seven hours before the drainer saw it as due.
 */
export const createDatabase = (databaseUrl: string, schema: DatabaseSchema) =>
  drizzle({
    client: new SQL(databaseUrl, { connection: { TimeZone: "UTC" } }),
    schema,
  });

export type Database = ReturnType<typeof createDatabase>;

/**
 * `@nestjs/drizzle` owns the provider's lifecycle: it is global, and it closes
 * `db.$client` on application shutdown. The database is still built here so
 * `Database` keeps the schema's types.
 */
export const DatabaseModule = {
  register: (schema: DatabaseSchema): DynamicModule =>
    DrizzleModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppEnv, true>) => ({
        db: createDatabase(config.get("DATABASE_URL", { infer: true }), schema),
      }),
    }),
};
