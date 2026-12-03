import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const drizzle = resolve(__dirname, "../../../drizzle");
const { entries } = JSON.parse(
  readFileSync(resolve(drizzle, "meta/_journal.json"), "utf8"),
) as { entries: { tag: string; when: number }[] };

// The migrator runs only what is dated after the newest one applied, and reports
// success: a migration dated before the one above it never reaches dev or prod.
test("each migration is dated after the one before it", () => {
  const dates = entries.map((entry) => entry.when);
  expect(dates).toEqual([...new Set(dates)].sort((a, b) => a - b));
});

test("the journal lists every migration file, in order", () => {
  const files = readdirSync(drizzle)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  expect(entries.map((entry) => `${entry.tag}.sql`)).toEqual(files);
});
