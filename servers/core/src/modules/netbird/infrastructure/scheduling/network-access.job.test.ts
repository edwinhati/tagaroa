import { expect, mock, test } from "bun:test";

import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

import type { Database } from "../../../../platform/database/database.module";
import type { SyncNetworkAccessUseCase } from "../../application/use-cases/sync-network-access.use-case";
import type { NetBirdConfig } from "../config/netbird.options";
import { NETWORK_ACCESS_LOCK, NetworkAccessJob } from "./network-access.job";

const setup = (
  rows: { locked: boolean }[] = [{ locked: true }],
  options: NetBirdConfig = null,
) => {
  const execute = mock(async (_query: SQL) => rows);
  const transaction = (run: (tx: { execute: typeof execute }) => unknown) =>
    run({ execute });
  const sync = { execute: mock(async () => {}) };
  const job = new NetworkAccessJob(
    sync as unknown as SyncNetworkAccessUseCase,
    { transaction } as unknown as Database,
    options,
  );
  return { execute, job, sync };
};

test("a pass takes the transaction-scoped advisory lock, then syncs", async () => {
  const { execute, job, sync } = setup();
  await job.tick();
  const query = new PgDialect().sqlToQuery(execute.mock.calls[0]![0]);
  expect(query.sql).toContain("pg_try_advisory_xact_lock");
  expect(query.params).toEqual([NETWORK_ACCESS_LOCK]);
  expect(sync.execute).toHaveBeenCalledTimes(1);
});

test.each([[[{ locked: false }]], [[]]])(
  "a replica without the lock (%j) leaves the pass to the one holding it",
  async (rows) => {
    const { job, sync } = setup(rows);
    await job.tick();
    expect(sync.execute).not.toHaveBeenCalled();
  },
);

test("a change made during a pass is synced after it, not skipped", async () => {
  const { job, sync } = setup();
  const pass = Promise.withResolvers<void>();
  sync.execute.mockReturnValueOnce(pass.promise);
  const first = job.tick();
  job.now();
  await Bun.sleep(0);
  expect(sync.execute).toHaveBeenCalledTimes(1);

  pass.resolve();
  await first;
  await Bun.sleep(0);
  expect(sync.execute).toHaveBeenCalledTimes(2);
});

test("a failed pass does not stop the change waiting on it", async () => {
  const { job, sync } = setup();
  const pass = Promise.withResolvers<void>();
  sync.execute.mockReturnValueOnce(pass.promise);
  const first = job.tick();
  job.now();

  pass.reject(new Error("NetBird is down"));
  await first;
  await Bun.sleep(0);
  expect(sync.execute).toHaveBeenCalledTimes(2);
});

test("starts at once when NetBird is configured, and not at all when it is not", async () => {
  const off = setup();
  off.job.onApplicationBootstrap();
  await Bun.sleep(0);
  expect(off.sync.execute).not.toHaveBeenCalled();

  const on = setup([{ locked: true }], {} as NonNullable<NetBirdConfig>);
  on.job.onApplicationBootstrap();
  await on.job.onModuleDestroy();
  expect(on.sync.execute).toHaveBeenCalledTimes(1);
});
