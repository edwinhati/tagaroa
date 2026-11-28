import { expect, test } from "bun:test";

import { placeholdersIn } from "./notifications";

// The editor's declared/undeclared warnings are only true while this reads
// `{{name}}` exactly as core's renderer (rendered-payload.vo.ts) does.
test("finds each placeholder once, with or without spaces inside the braces", () => {
  expect(
    placeholdersIn("Hi {{name}}, sign in as {{ email }} with {{password}}."),
  ).toEqual(["name", "email", "password"]);
  expect(placeholdersIn("{{name}} and {{ name }} again")).toEqual(["name"]);
});

test("text the renderer leaves alone is not a placeholder", () => {
  expect(placeholdersIn("")).toEqual([]);
  expect(placeholdersIn("No variables here.")).toEqual([]);
  expect(placeholdersIn("{name} {{}} {{first-name}} {{a.b}}")).toEqual([]);
});
