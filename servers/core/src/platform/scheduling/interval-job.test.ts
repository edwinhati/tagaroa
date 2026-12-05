import { expect, mock, spyOn, test } from "bun:test";

import { IntervalJob } from "./interval-job";

class Job extends IntervalJob {
  readonly run = mock(async () => {});
  protected readonly failure = "The test pass failed";

  constructor(
    private readonly plan: { everyMs: number; atStartup: boolean } | null,
  ) {
    super();
  }

  protected schedule() {
    return this.plan;
  }

  get log() {
    return this.logger;
  }
}

// The error a pass throws can carry the rows and credentials it was handling.
test("a failed pass logs its sentence and nothing of the error", async () => {
  const job = new Job(null);
  const error = spyOn(job.log, "error").mockImplementation(() => {});
  job.run.mockRejectedValueOnce(new Error("password=hunter2 rejected"));

  await job.tick();

  expect(error.mock.calls).toEqual([["The test pass failed"]]);
});

test("no schedule starts no timer and runs nothing", async () => {
  const job = new Job(null);
  const interval = spyOn(globalThis, "setInterval");
  try {
    job.onApplicationBootstrap();
    expect(interval).not.toHaveBeenCalled();
    expect(job.run).not.toHaveBeenCalled();
  } finally {
    interval.mockRestore();
    await job.onModuleDestroy();
  }
});

test("a schedule not run at startup waits for its first interval", async () => {
  const job = new Job({ atStartup: false, everyMs: 5_000 });
  const interval = spyOn(globalThis, "setInterval");
  try {
    job.onApplicationBootstrap();
    expect(job.run).not.toHaveBeenCalled();
    expect(interval.mock.calls[0]![1]).toBe(5_000);

    (interval.mock.calls[0]![0] as () => void)();
    await job.idle();
    expect(job.run).toHaveBeenCalledTimes(1);
  } finally {
    await job.onModuleDestroy();
    interval.mockRestore();
  }
});

test("a schedule run at startup passes once at once, then on its interval", async () => {
  const job = new Job({ atStartup: true, everyMs: 5_000 });
  const interval = spyOn(globalThis, "setInterval");
  try {
    job.onApplicationBootstrap();
    await job.idle();
    expect(job.run).toHaveBeenCalledTimes(1);
    expect(interval.mock.calls[0]![1]).toBe(5_000);

    (interval.mock.calls[0]![0] as () => void)();
    await job.idle();
    expect(job.run).toHaveBeenCalledTimes(2);
  } finally {
    await job.onModuleDestroy();
    interval.mockRestore();
  }
});

test("shutdown clears the timer, so a later interval starts nothing", async () => {
  const job = new Job({ atStartup: false, everyMs: 5_000 });
  const interval = spyOn(globalThis, "setInterval");
  const clear = spyOn(globalThis, "clearInterval");
  try {
    job.onApplicationBootstrap();
    await job.onModuleDestroy();
    expect(clear).toHaveBeenCalledWith(interval.mock.results[0]!.value);

    (interval.mock.calls[0]![0] as () => void)();
    await job.idle();
    expect(job.run).not.toHaveBeenCalled();
  } finally {
    interval.mockRestore();
    clear.mockRestore();
  }
});

test("a tick while a pass runs is skipped, not queued, and shutdown waits for the pass", async () => {
  const job = new Job(null);
  let finish!: () => void;
  job.run.mockImplementationOnce(
    () => new Promise<void>((resolve) => (finish = resolve)),
  );

  const first = job.tick();
  await job.tick();
  expect(job.run).toHaveBeenCalledTimes(1);

  // Asked for again while the pass runs, as a NetBird change does.
  const queued = job.idle().then(() => job.tick());

  let stopped = false;
  const stopping = job.onModuleDestroy().then(() => (stopped = true));
  // A macrotask, so every microtask a shutdown that didn't wait would need has run.
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(stopped).toBe(false);

  finish();
  await Promise.all([first, stopping, queued]);
  expect(stopped).toBe(true);

  // The pool closes next, so neither the queued pass nor a later one may start.
  await job.tick();
  expect(job.run).toHaveBeenCalledTimes(1);
});

test("a tick after the last pass finished runs again", async () => {
  const job = new Job(null);

  await job.tick();
  await job.tick();

  expect(job.run).toHaveBeenCalledTimes(2);
});
