import { expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { networkStatusLine } from "./network-access";

const MINUTE = 60_000;
const readAt = Date.parse("2026-12-05T12:00:00Z");
const at = (minutesAgo: number) =>
  new Date(readAt - minutesAgo * MINUTE).toISOString();
const line = (status: {
  failedAt: string | null;
  failure: string | null;
  succeededAt: string | null;
}) => renderToStaticMarkup(networkStatusLine(status, readAt));

test("a pass that failed after the last success reads as out of step, with its reason", () => {
  const html = line({
    failedAt: at(1),
    failure: "NetBird answered 503.",
    succeededAt: at(2),
  });
  expect(html).toContain("NetBird is not in step.");
  expect(html).toContain("NetBird answered 503.");
});

test("a failure older than the last success is over", () => {
  const html = line({ failedAt: at(2), failure: null, succeededAt: at(1) });
  expect(html).not.toContain("not in step");
  expect(html).toContain("NetBird last synced at");
});

test("a failure with no success ever is out of step", () => {
  expect(
    line({
      failedAt: at(1),
      failure: "NetBird answered 401.",
      succeededAt: null,
    }),
  ).toContain("No pass has succeeded yet.");
});

test("no pass yet, or none for over five minutes, may be out of step", () => {
  for (const succeededAt of [null, at(5.5)])
    expect(line({ failedAt: null, failure: null, succeededAt })).toContain(
      "NetBird may be out of step.",
    );
});

test("a success within five minutes is in step", () => {
  const html = line({ failedAt: null, failure: null, succeededAt: at(4.9) });
  expect(html).not.toContain("out of step");
  expect(html).toContain("NetBird last synced at");
});
