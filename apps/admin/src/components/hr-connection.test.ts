import { expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { statusLine } from "./hr-connection";

const HOUR = 60 * 60_000;
const readAt = Date.parse("2026-12-05T12:00:00Z");
const at = (hoursAgo: number) =>
  new Date(readAt - hoursAgo * HOUR).toISOString();
const line = (status: {
  failedAt: string | null;
  failure: string | null;
  succeededAt: string | null;
}) => renderToStaticMarkup(statusLine({ configured: true, ...status }, readAt));

test("a pass that failed after the last success reads as out of step, with its reason", () => {
  const html = line({
    failedAt: at(0.5),
    failure: "Frappe answered 500.",
    succeededAt: at(1.5),
  });
  expect(html).toContain("Frappe HR is not in step.");
  expect(html).toContain("Frappe answered 500.");
});

test("a failure older than the last success is over", () => {
  const html = line({
    failedAt: at(2),
    failure: null,
    succeededAt: at(1),
  });
  expect(html).not.toContain("not in step");
  expect(html).toContain("Frappe HR last synced at");
});

test("a failure with no success ever is out of step", () => {
  expect(
    line({
      failedAt: at(1),
      failure: "Frappe answered 401.",
      succeededAt: null,
    }),
  ).toContain("No pass has succeeded yet.");
});

test("no pass yet, or none for over three hours, may be out of step", () => {
  for (const succeededAt of [null, at(3.5)])
    expect(line({ failedAt: null, failure: null, succeededAt })).toContain(
      "Frappe HR may be out of step.",
    );
});

test("a success within three hours is in step", () => {
  const html = line({ failedAt: null, failure: null, succeededAt: at(2.9) });
  expect(html).not.toContain("out of step");
  expect(html).toContain("Frappe HR last synced at");
});
