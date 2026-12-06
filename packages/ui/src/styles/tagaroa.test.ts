import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("tagaroa.css", import.meta.url), "utf8");

// This sheet is unlayered, so any `box-shadow` it gives every button beats the
// `focus-visible:ring-3` utility in Tailwind's utilities layer.
test("the button rule leaves the focus ring's box-shadow alone", () => {
  const rule = css.match(/^\[data-slot="button"\] \{([^}]*)\}/m)?.[1];
  expect(rule).toBeDefined();
  expect(rule).not.toMatch(/(^|[\s;])box-shadow:/);
});
