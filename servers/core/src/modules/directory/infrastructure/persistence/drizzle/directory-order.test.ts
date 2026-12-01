import { expect, test } from "bun:test";

import { type SQL, sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

import { type Database } from "../../../../../platform/database/database.module";
import { DrizzlePersonRepository } from "./drizzle-person.repository";
import { DrizzlePositionRepository } from "./drizzle-position.repository";
import { DrizzleSessionRepository } from "./drizzle-session.repository";
import { DrizzleSubsidiaryRepository } from "./drizzle-subsidiary.repository";

/**
 * `/api/directory` and its dashboard page these lists with a fresh read per
 * page, so each read must order the rows the same way every time: a name, a
 * title or a timestamp alone ties, and tied rows may come back in any order.
 */
const orderOf = async (
  read: (database: Database) => Promise<unknown>,
): Promise<string> => {
  let order: SQL[] = [];
  const query = {
    from: () => query,
    orderBy: (...columns: SQL[]) => {
      order = columns;
      return Object.assign(Promise.resolve([]), {
        limit: () => Promise.resolve([]),
      });
    },
    where: () => query,
  };
  await read({ select: () => query } as unknown as Database);
  return new PgDialect().sqlToQuery(sql.join(order, sql`, `)).sql;
};

test("people break a shared name by id", async () => {
  expect(
    await orderOf((database) =>
      new DrizzlePersonRepository(database).listAll(),
    ),
  ).toBe('"auth"."user"."name" asc, "auth"."user"."id" asc');
});

test("subsidiaries and teams break a shared name by id", async () => {
  expect(
    await orderOf((database) =>
      new DrizzleSubsidiaryRepository(database).listSubsidiaries(),
    ),
  ).toBe('"auth"."organization"."name" asc, "auth"."organization"."id" asc');
  expect(
    await orderOf((database) =>
      new DrizzleSubsidiaryRepository(database).listTeams(),
    ),
  ).toBe('"auth"."team"."name" asc, "auth"."team"."id" asc');
});

test("positions break a shared title by id", async () => {
  expect(
    await orderOf((database) => new DrizzlePositionRepository(database).list()),
  ).toBe(
    '"directory"."person_position"."title" asc, "directory"."person_position"."id" asc',
  );
});

test("a person's linked accounts break a shared creation time by id", async () => {
  expect(
    await orderOf((database) =>
      new DrizzlePersonRepository(database).linkedAccountsOf("u1"),
    ),
  ).toBe('"auth"."account"."created_at" asc, "auth"."account"."id" asc');
});

test("sign-ins on the timeline break a shared creation time by id", async () => {
  expect(
    await orderOf((database) =>
      new DrizzleSessionRepository(database).listSignIns(10),
    ),
  ).toBe('"auth"."session"."created_at" desc, "auth"."session"."id" desc');
});
