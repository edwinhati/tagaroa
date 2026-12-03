import { expect, test } from "bun:test";

import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

import type { Database } from "../../../../../platform/database/database.module";
import { unitLineage } from "./unit-lineage";

/** The one query it makes, answered from a map of unit to parent. */
const tree = (parents: Record<string, string | null>) => {
  const asked: unknown[] = [];
  const database = {
    select: () => ({
      from: () => ({
        where: (where: SQL) => ({
          limit: async () => {
            const id = new PgDialect().sqlToQuery(where).params[0] as string;
            asked.push(id);
            return id in parents ? [{ parent: parents[id] }] : [];
          },
        }),
      }),
    }),
  } as unknown as Database;
  return { asked, database };
};

test("the unit and every unit above it, nearest first", async () => {
  const { database } = tree({ desk: "section", section: "top", top: null });
  expect(await unitLineage(database, "desk")).toEqual([
    "desk",
    "section",
    "top",
  ]);
  expect(await unitLineage(database, "top")).toEqual(["top"]);
});

test("a loop in the tree ends at the first repeated unit", async () => {
  const { asked, database } = tree({ a: "b", b: "c", c: "b", self: "self" });
  expect(await unitLineage(database, "a")).toEqual(["a", "b", "c"]);
  expect(asked).toEqual(["a", "b", "c"]);
  expect(await unitLineage(database, "self")).toEqual(["self"]);
});

test("a parent that is gone ends the lineage", async () => {
  const { database } = tree({ desk: "gone" });
  expect(await unitLineage(database, "desk")).toEqual(["desk", "gone"]);
});
