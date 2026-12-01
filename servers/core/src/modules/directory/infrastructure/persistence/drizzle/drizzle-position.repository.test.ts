import { expect, test } from "bun:test";

import { type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

import { type Database } from "../../../../../platform/database/database.module";
import { DrizzlePositionRepository } from "./drizzle-position.repository";

/** The WHERE clause `remove` deletes with, and its parameters. */
const removal = async (organizationId: string | null) => {
  let where: SQL | undefined;
  const query = {
    returning: () => Promise.resolve([]),
    where: (condition: SQL) => {
      where = condition;
      return query;
    },
  };
  await new DrizzlePositionRepository({
    delete: () => query,
  } as unknown as Database).remove("u1", organizationId);
  return new PgDialect().sqlToQuery(where!);
};

test("removing a group position matches no subsidiary", async () => {
  const { params, sql } = await removal(null);
  expect(sql).toContain('"organization_id" is null');
  expect(params).toEqual(["u1"]);
});

// The group scope is stored as the key "group", so a key match would let
// DELETE /directory/positions/subsidiaries/group/u1 remove u1's group position.
test("a subsidiary called group never names the group position", async () => {
  const { params, sql } = await removal("group");
  expect(sql).toContain('"organization_id" = $2');
  expect(sql).not.toContain("scope_key");
  expect(params).toEqual(["u1", "group"]);
});
