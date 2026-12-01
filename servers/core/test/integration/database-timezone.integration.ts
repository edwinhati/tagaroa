import { expect, test } from "bun:test";

import { TEST_DATABASE_URL } from "@repo/test-support/e2e-stack";
import { SQL } from "bun";
import { lte } from "drizzle-orm";
import { integer, pgTable, timestamp } from "drizzle-orm/pg-core";

import { createDatabase } from "../../src/platform/database/database.module";
import { prepareTestDatabase } from "../database";

// Shaped like `notification.message.next_attempt_at`: no time zone, `now()` default.
const queue = pgTable("queue", {
  id: integer("id").primaryKey(),
  nextAttemptAt: timestamp("next_attempt_at").notNull().defaultNow(),
});

/** The test server, as the given role and database. */
const on = (role: string, database: string) => {
  const url = new URL(TEST_DATABASE_URL);
  url.username = role;
  url.password = role;
  url.pathname = `/${database}`;
  return url.toString();
};

test("a row stamped by now() is due at once on a server that is not on UTC", async () => {
  await prepareTestDatabase();
  const name = `timezone_${crypto.randomUUID().replaceAll("-", "")}`;
  const admin = new SQL(on("postgres", "postgres"));
  let client: SQL | undefined;
  try {
    await admin.unsafe(`CREATE DATABASE ${name} OWNER tagaroa`);
    // Seven hours ahead of UTC, as a Homebrew Postgres in Jakarta is.
    await admin.unsafe(`ALTER DATABASE ${name} SET timezone TO 'Asia/Jakarta'`);
    const database = createDatabase(on("tagaroa", name), { queue });
    client = database.$client;
    await client`create table queue (id integer primary key, next_attempt_at timestamp not null default now())`;

    await database.insert(queue).values({ id: 1 });
    // Drizzle sends a Date as UTC, so `now()` must write UTC as well, or the
    // message waits out the server's offset before the drainer sees it.
    const due = await database
      .select({ id: queue.id })
      .from(queue)
      .where(lte(queue.nextAttemptAt, new Date(Date.now() + 1_000)));
    expect(due).toEqual([{ id: 1 }]);

    const [row] = await database.select().from(queue);
    expect(Math.abs(row!.nextAttemptAt.getTime() - Date.now())).toBeLessThan(
      60_000,
    );
  } finally {
    await client?.close();
    await admin.unsafe(`DROP DATABASE IF EXISTS ${name}`);
    await admin.close();
  }
}, 60_000);
