import { expect, test } from "bun:test";

import { placeholdersIn, smsSegments } from "./notifications";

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

test("a text past one SMS is billed in 153-character parts", () => {
  expect(smsSegments(0)).toBe(1);
  expect(smsSegments(160)).toBe(1);
  expect(smsSegments(161)).toBe(2);
  expect(smsSegments(306)).toBe(2);
  // 160 per part would still say two here.
  expect(smsSegments(307)).toBe(3);
  expect(smsSegments(320)).toBe(3);
  expect(smsSegments(459)).toBe(3);
  expect(smsSegments(460)).toBe(4);
});
