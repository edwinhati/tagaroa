import { expect, test } from "bun:test";
import type { IncomingMessage } from "node:http";

import { clientAddress } from "./rate-limit";

const request = (
  headers: Record<string, string>,
  remoteAddress: string | undefined,
) => ({ headers, socket: { remoteAddress } }) as unknown as IncomingMessage;

test("a request through a trusted proxy is counted by the client it forwarded", () => {
  expect(
    clientAddress(
      request({ "x-forwarded-for": "203.0.113.7, 10.0.0.4" }, "10.0.0.9"),
      ["10.0.0.0/8"],
    ),
  ).toBe("203.0.113.7");
});

// Better Auth reads NODE_ENV once, as it loads, and outside production answers
// 127.0.0.1 for a request it cannot place, so the fallback is only reachable
// in a process that starts in production.
test("in production, a request with no forwarded address is counted by its connection", () => {
  const script = `
    import { clientAddress } from ${JSON.stringify(`${__dirname}/rate-limit.ts`)};
    const at = (remoteAddress) =>
      clientAddress({ headers: {}, socket: { remoteAddress } }, ["10.0.0.0/8"]);
    console.log(JSON.stringify([at("198.51.100.66"), at(undefined)]));
  `;
  const run = Bun.spawnSync([process.execPath, "-e", script], {
    env: { ...process.env, NODE_ENV: "production", TEST: "" },
  });
  expect(run.exitCode).toBe(0);
  expect(JSON.parse(run.stdout.toString())).toEqual([
    "198.51.100.66",
    "unknown",
  ]);
});
