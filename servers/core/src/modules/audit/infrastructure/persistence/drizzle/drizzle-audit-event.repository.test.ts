import { expect, test } from "bun:test";

import { type SQL, sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

import { type Database } from "../../../../../platform/database/database.module";
import { DrizzleAuditEventRepository } from "./drizzle-audit-event.repository";

test("the newest events break a shared timestamp by id", async () => {
  let order: SQL[] = [];
  const query = {
    from: () => query,
    orderBy: (...columns: SQL[]) => {
      order = columns;
      return { limit: () => Promise.resolve([]) };
    },
  };
  await new DrizzleAuditEventRepository({
    select: () => query,
  } as unknown as Database).listNewestFirst(10);

  // The dashboard pages the timeline with a fresh read per page; events
  // recorded in one millisecond must not trade places between those reads.
  expect(new PgDialect().sqlToQuery(sql.join(order, sql`, `)).sql).toBe(
    '"directory"."auth_audit_event"."created_at" desc, "directory"."auth_audit_event"."id" desc',
  );
});
