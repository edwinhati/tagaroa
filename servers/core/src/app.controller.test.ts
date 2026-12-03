import { expect, test } from "bun:test";

import { ServiceUnavailableException } from "@nestjs/common";

import { AppController } from "./app.controller";
import type { Database } from "./platform/database/database.module";

const controller = (execute: () => Promise<unknown>) =>
  new AppController({ execute } as unknown as Database);

test("readiness follows the database; liveness does not", async () => {
  expect(await controller(async () => []).readiness()).toEqual({
    status: "ok",
  });

  const down = controller(async () => {
    throw new Error("password=hunter2 refused");
  });
  expect(down.liveness()).toEqual({ status: "ok" });
  const error = await down.readiness().catch((thrown: unknown) => thrown);
  expect(error).toBeInstanceOf(ServiceUnavailableException);
  // The driver's message can carry the connection string.
  expect((error as ServiceUnavailableException).getResponse()).toEqual({
    status: "error",
  });
});
