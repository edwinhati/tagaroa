import { expect, test } from "bun:test";

import { ConflictException } from "@nestjs/common";

import {
  conflictOnUniqueViolation,
  isUniqueViolation,
} from "./unique-violation";

test("recognises 23505 directly, as Bun SQL's errno, or under Drizzle's cause", () => {
  expect(isUniqueViolation({ code: "23505" })).toBe(true);
  expect(isUniqueViolation({ errno: "23505" })).toBe(true);
  expect(
    isUniqueViolation(new Error("query failed", { cause: { code: "23505" } })),
  ).toBe(true);
});

test("other errors, nothing, and a self-referencing cause are not violations", () => {
  const looped: { cause?: unknown; code: string } = { code: "23503" };
  looped.cause = looped;

  expect(isUniqueViolation({ code: "23503" })).toBe(false);
  expect(isUniqueViolation(undefined)).toBe(false);
  expect(isUniqueViolation(null)).toBe(false);
  expect(isUniqueViolation(looped)).toBe(false);
});

test("a write that lost the race answers 409; any other failure passes through", async () => {
  await expect(
    conflictOnUniqueViolation(async () => {
      throw { code: "23505" };
    }, "Taken."),
  ).rejects.toBeInstanceOf(ConflictException);

  const other = new Error("connection reset");
  await expect(
    conflictOnUniqueViolation(async () => {
      throw other;
    }, "Taken."),
  ).rejects.toBe(other);

  expect(await conflictOnUniqueViolation(async () => 7, "Taken.")).toBe(7);
});
