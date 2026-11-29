import { describe, expect, test } from "bun:test";

import { pgTable } from "drizzle-orm/pg-core";

import { jsonb } from "./jsonb";

const table = pgTable("jsonb_codec", {
  payload: jsonb<unknown>("payload"),
});

describe("jsonb", () => {
  test("hands the value to the driver unserialised", () => {
    const value = { body: "Hello" };
    // Stringifying here is the double encode Bun's SQL would store as a scalar.
    expect(table.payload.mapToDriverValue(value)).toBe(value);
  });

  test("parses the text Bun returns on some paths", () => {
    expect(table.payload.mapFromDriverValue('{"body":"Hello"}')).toEqual({
      body: "Hello",
    });
  });

  test("passes through a value Bun already parsed", () => {
    const value = { body: "Hello" };
    expect(table.payload.mapFromDriverValue(value)).toBe(value);
  });

  test("keeps text that is not JSON rather than throwing on read", () => {
    expect(table.payload.mapFromDriverValue("not json")).toBe("not json");
  });
});
