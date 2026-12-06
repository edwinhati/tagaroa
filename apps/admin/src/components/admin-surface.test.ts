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
  expect(markup).toContain('aria-hidden="true"');
  expect(markup).not.toContain("<style");
});
