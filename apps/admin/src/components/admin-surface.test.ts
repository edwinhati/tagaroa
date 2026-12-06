import { expect, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { PanelSkeleton } from "./admin-surface";

test("a loading panel tells assistive tech it is loading, and hides its shapes", () => {
  const markup = renderToStaticMarkup(
    createElement(PanelSkeleton, { rows: 2 }),
  );

  expect(markup).toContain('role="status"');
  expect(markup).toContain('aria-busy="true"');
  expect(markup).toContain("Loading…");
  // Nothing around the status line hides it; only the shapes after it are hidden.
  const [beforeStatus, afterStatus] = markup.split("Loading…");
  expect(beforeStatus).not.toContain("aria-hidden");
  expect(afterStatus).toContain('aria-hidden="true"');
  expect(markup).not.toContain("<style");
});
