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
    // An array, not an object: parsing `[1]` again would give back `1`.
    const value = [1];
    expect(table.payload.mapFromDriverValue(value)).toBe(value);
  });

  // Postgres never sends non-JSON text for jsonb, so this is a string value Bun
  // already parsed; it must come back as it is rather than throw.
  test("returns an already-parsed string that is not JSON as it is", () => {
    for (const value of ["not json", "{not json", "[not json"])
      expect(table.payload.mapFromDriverValue(value)).toBe(value);
  });

  test("keeps an already-parsed string that reads as a JSON scalar a string", () => {
    for (const value of ["123", "true", "null", '"quoted"']) {
      expect(table.payload.mapFromDriverValue(value)).toBe(value);
    }
  });
});
