import { expect, test } from "bun:test";

import {
  dayTick,
  type Overview,
  overviewSummary,
  placeholdersIn,
  smsParts,
} from "./notifications";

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

const parts = (text: string) => smsParts(text).segments;

test("a GSM-7 text past one SMS is billed in 153-character parts", () => {
  expect(parts("")).toBe(1);
  expect(parts("a".repeat(160))).toBe(1);
  expect(parts("a".repeat(161))).toBe(2);
  expect(parts("a".repeat(306))).toBe(2);
  // 160 per part would still say two here.
  expect(parts("a".repeat(307))).toBe(3);
  expect(parts("a".repeat(459))).toBe(3);
  expect(parts("a".repeat(460))).toBe(4);
});

test("an extension character such as € takes two of the 160", () => {
  expect(smsParts("€".repeat(80))).toEqual({
    length: 160,
    single: 160,
    segments: 1,
  });
  expect(parts(`${"€".repeat(80)}a`)).toBe(2);
});

test("one character outside GSM-7 bills the whole text as UCS-2: 70, then 67 per part", () => {
  expect(smsParts(`${"a".repeat(69)}é`).single).toBe(160); // é is GSM-7
  expect(smsParts(`${"a".repeat(69)}ł`)).toEqual({
    length: 70,
    single: 70,
    segments: 1,
  });
  expect(parts(`${"a".repeat(70)}ł`)).toBe(2);
  expect(parts(`${"a".repeat(133)}ł`)).toBe(2);
  expect(parts(`${"a".repeat(134)}ł`)).toBe(3);
  // An emoji is two UTF-16 code units.
  expect(smsParts("👋".repeat(35))).toEqual({
    length: 70,
    single: 70,
    segments: 1,
  });
});

test("a part never splits a character, so it can end one short", () => {
  // 306 septets would fit two parts of 153, but the € straddles the first
  // boundary: its escape cannot end part one, so part one holds 152.
  expect(smsParts(`${"a".repeat(152)}€${"a".repeat(152)}`)).toEqual({
    length: 306,
    single: 160,
    segments: 3,
  });
  // Likewise an emoji's surrogate pair across the 67th code unit.
  expect(smsParts(`${"a".repeat(66)}👋${"a".repeat(66)}`)).toEqual({
    length: 134,
    single: 70,
    segments: 3,
  });
});

const summary = (
  totals: Partial<Overview["totals"]>,
  series: { sent: number; failed: number }[] = [],
) =>
  overviewSummary({
    channels: [{ configured: true } as Overview["channels"][number]],
    series: series.map((day) => ({ ...day, day: "2026-12-01" })),
    totals: {
      delivered: 0,
      failed: 0,
      queued: 0,
      sent: 0,
      suppressed: 0,
      ...totals,
    },
  });

test("a day when every message failed says so, and counts none as sent", () => {
  expect(summary({ failed: 5 }, [{ failed: 5, sent: 0 }])).toBe(
    "Nothing sent in the last 24 hours, 5 failed.",
  );
  expect(
    summary({ failed: 5 }, [
      { failed: 0, sent: 3 },
      { failed: 5, sent: 0 },
    ]),
  ).toBe(
    "Nothing sent in the last 24 hours, 5 failed; 3 sent in the last 14 days.",
  );
});

test("the overview's sentence covers a working day, a quiet one and an empty fortnight", () => {
  expect(summary({ delivered: 3, failed: 1, sent: 4 })).toBe(
    "4 sent in the last 24 hours, 75% delivered, 1 failed.",
  );
  expect(summary({}, [{ failed: 2, sent: 7 }])).toBe(
    "Nothing sent in the last 24 hours; 7 sent in the last 14 days.",
  );
  expect(summary({}, [{ failed: 2, sent: 0 }])).toBe(
    "Nothing has been sent in the last 14 days.",
  );
});

test("a chart too narrow for every label still ends on Today and names each month", () => {
  const series = ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"].map(
    (day) => ({ day, failed: 0, sent: 1 }),
  );
  const label = (day: string, month?: "short") =>
    new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
      day: "numeric",
      month,
      timeZone: "UTC",
    });
  const drawn = (days: string[]) =>
    days.map((day, index) => dayTick(series, day, index));

  expect(drawn(series.map(({ day }) => day))).toEqual([
    label("2026-11-29", "short"),
    label("2026-11-30"),
    label("2026-12-01", "short"),
    "Today",
  ]);
  // Recharts dropped the first label, and counts the rest from 0.
  expect(drawn(["2026-11-30", "2026-12-01", "2026-12-02"])).toEqual([
    label("2026-11-30", "short"),
    label("2026-12-01", "short"),
    "Today",
  ]);
});
