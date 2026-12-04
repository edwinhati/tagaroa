import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";

import { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";

import { DrizzleEmployeeLinkRepository } from "../../src/modules/hr/infrastructure/persistence/drizzle/drizzle-employee-link.repository";
import type { Database } from "../../src/platform/database/database.module";
import { prepareTestDatabase, testEnv } from "../database";

setDefaultTimeout(60_000);

/**
 * What the admin console's Frappe HR panel reads and writes: which company a
 * subsidiary syncs from (ADR 0005), and how the last reconcile pass went.
 */
const run = crypto.randomUUID().slice(0, 8);
const org = `org-links-${run}`;
const other = `org-links-other-${run}`;
const company = (name: string) => `${name} ${run}`;

let client: SQL;
let links: DrizzleEmployeeLinkRepository;

beforeAll(async () => {
  await prepareTestDatabase();
  client = new SQL(testEnv.DATABASE_URL);
  links = new DrizzleEmployeeLinkRepository(
    drizzle({ client }) as unknown as Database,
  );
  for (const id of [org, other])
    await client`insert into auth.organization (id, name, slug, created_at) values (${id}, ${id}, ${id}, now())`;
});

afterAll(async () => {
  await client`delete from auth.organization where id in (${org}, ${other})`;
  await client.close();
});

const companyOf = async (organizationId: string) =>
  [...(await links.subsidiaries())].find(
    ([, id]) => id === organizationId,
  )?.[0];

test("a subsidiary syncs from one company, replaced by the next and cleared by none", async () => {
  expect(await links.organizationExists(org)).toBe(true);
  expect(await links.organizationExists(`missing-${run}`)).toBe(false);

  await links.linkCompany(org, company("Alpha"));
  expect(await companyOf(org)).toBe(company("Alpha"));

  await links.linkCompany(org, company("Beta"));
  expect(await companyOf(org)).toBe(company("Beta"));
  expect((await links.subsidiaries()).has(company("Alpha"))).toBe(false);

  await links.linkCompany(org, null);
  expect(await companyOf(org)).toBeUndefined();
});

test("one company syncs into one subsidiary only", async () => {
  await links.linkCompany(org, company("Shared"));
  await expect(links.linkCompany(other, company("Shared"))).rejects.toThrow();
  // The refused link left the other subsidiary as it was.
  expect(await companyOf(other)).toBeUndefined();
  expect(await companyOf(org)).toBe(company("Shared"));
  await links.linkCompany(org, null);
});

test("a deleted subsidiary takes its company link with it", async () => {
  const gone = `org-links-gone-${run}`;
  await client`insert into auth.organization (id, name, slug, created_at) values (${gone}, ${gone}, ${gone}, now())`;
  await links.linkCompany(gone, company("Gone"));
  await client`delete from auth.organization where id = ${gone}`;
  expect((await links.subsidiaries()).has(company("Gone"))).toBe(false);
});

test("a failed pass keeps the last success, and a success clears the failure but not when it was", async () => {
  await links.recordPass(null);
  const succeeded = await links.status();
  expect(succeeded.failure).toBeNull();
  expect(succeeded.succeededAt).toBeInstanceOf(Date);

  await links.recordPass("Frappe answered 503.");
  const failed = await links.status();
  expect(failed.failure).toBe("Frappe answered 503.");
  expect(failed.failedAt).toBeInstanceOf(Date);
  expect(failed.succeededAt).toEqual(succeeded.succeededAt);

  await links.recordPass(null);
  const recovered = await links.status();
  expect(recovered.failure).toBeNull();
  expect(recovered.failedAt).toEqual(failed.failedAt);
  expect(recovered.succeededAt!.getTime()).toBeGreaterThanOrEqual(
    failed.failedAt!.getTime(),
  );
  expect(
    Number((await client`select count(*) as n from hr.sync_status`)[0].n),
  ).toBe(1);
});
