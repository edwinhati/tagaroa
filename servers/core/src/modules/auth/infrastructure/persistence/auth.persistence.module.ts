import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { Module } from "@nestjs/common";
import type { Where } from "better-auth";

import {
  DATABASE,
  type Database,
} from "../../../../platform/database/database.module";
import * as schema from "./drizzle/schema";

export interface AuthRepository {
  readonly adapter: ReturnType<typeof drizzleAdapter>;
  readonly supportsJoins: boolean;
}

export const AUTH_REPOSITORY = Symbol("AUTH_REPOSITORY");

/** The account columns the People page searches as someone types. */
const SEARCHED = new Set(["email", "name"]);

/**
 * `/admin/list-users` searches with a bare `LIKE`: "ana" misses "Ana", and a
 * typed `%` or `_` matches anything. Held to the search rule every core
 * collection follows instead (docs/agents/api.md). The route has no option for
 * either, so the clause is changed on its way to the database.
 */
export const typedSearch = (model: string, where?: Where[]) =>
  model !== "user"
    ? where
    : where?.map((clause) =>
        clause.operator === "contains" &&
        SEARCHED.has(clause.field) &&
        typeof clause.value === "string"
          ? {
              ...clause,
              mode: "insensitive" as const,
              value: clause.value.replace(/[\\%_]/g, "\\$&"),
            }
          : clause,
      );

const searchable =
  (create: ReturnType<typeof drizzleAdapter>): typeof create =>
  (options) => {
    const adapter = create(options);
    const { count, findMany } = adapter;
    // Set in place: Better Auth keys its schema check on this very object.
    adapter.count = (data) =>
      count({ ...data, where: typedSearch(data.model, data.where) });
    adapter.findMany = (data) =>
      findMany({ ...data, where: typedSearch(data.model, data.where) });
    return adapter;
  };

const repository = (
  database: Parameters<typeof drizzleAdapter>[0],
  supportsJoins: boolean,
): AuthRepository => ({
  adapter: searchable(
    drizzleAdapter(database, {
      provider: "pg",
      schema,
      schemaName: "auth",
      transaction: supportsJoins,
    }),
  ),
  supportsJoins,
});

export const createAuthMetadataRepository = (): AuthRepository =>
  repository({}, false);

export const createAuthRepository = (
  database: Parameters<typeof drizzleAdapter>[0],
): AuthRepository => repository(database, true);

@Module({
  exports: [AUTH_REPOSITORY],
  providers: [
    {
      inject: [DATABASE],
      provide: AUTH_REPOSITORY,
      useFactory: (database: Database) => createAuthRepository(database),
    },
  ],
})
export class AuthPersistenceModule {}
