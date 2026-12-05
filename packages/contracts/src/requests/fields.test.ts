import { expect, test } from "bun:test";

import { EVIDENCE_LENGTH } from "../identity";
import {
  evidenceText,
  NOT_AN_OBJECT,
  objectBody,
  requiredText,
  timestampOf,
} from "./fields";

const issue = (result: {
  success: boolean;
  error?: { issues: { message: string }[] };
}) => (result.success ? undefined : result.error!.issues[0]!.message);

test("objectBody refuses anything but an object with its one sentence", () => {
  const body = objectBody({});
  for (const value of [null, [], "text", 1, undefined])
    expect(issue(body.safeParse(value))).toBe(NOT_AN_OBJECT);
});

test("requiredText trims, refuses blank, and caps the trimmed length", () => {
  const name = requiredText("Name", 3);
  expect(name.parse("  abc  ")).toBe("abc");
  expect(issue(name.safeParse("   "))).toBe("Name is required.");
  expect(issue(name.safeParse(7))).toBe("Name is required.");
  expect(issue(name.safeParse("abcd"))).toBe(
    "Name must be 3 characters or fewer.",
  );
  expect(requiredText("Name").parse("x".repeat(10_000))).toHaveLength(10_000);
});

test("evidenceText holds the trimmed text to the evidence bounds", () => {
  const evidence = evidenceText("Bad evidence.");
  const { max, min } = EVIDENCE_LENGTH;
  expect(evidence.parse(` ${"e".repeat(min)} `)).toBe("e".repeat(min));
  expect(evidence.parse("e".repeat(max))).toHaveLength(max);
  for (const value of [
    `${" ".repeat(min)}${"e".repeat(min - 1)}`,
    "e".repeat(max + 1),
    undefined,
  ])
    expect(issue(evidence.safeParse(value))).toBe("Bad evidence.");
});

test("timestampOf takes text Postgres can hold, years 1 to 9999 in UTC", () => {
  expect(timestampOf("0001-01-01T00:00:00Z")?.toISOString()).toBe(
    "0001-01-01T00:00:00.000Z",
  );
  expect(timestampOf("9999-12-31T23:59:59Z")?.toISOString()).toBe(
    "9999-12-31T23:59:59.000Z",
  );
  for (const value of [
    "0000-12-31T23:59:59Z",
    // Year 9999 locally, 10000 in UTC.
    "9999-12-31T23:59:59-01:00",
    "+010000-01-01T00:00:00Z",
    "not a date",
    "",
    0,
    null,
    undefined,
    new Date(),
  ])
    expect(timestampOf(value)).toBeUndefined();
});
