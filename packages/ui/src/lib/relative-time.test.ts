import { expect, test } from "bun:test";

import { relativeTime } from "./relative-time.js";

const now = new Date("2026-11-27T12:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

test("nothing reads as a dash", () => {
  expect(relativeTime(null, now)).toBe("—");
  expect(relativeTime(undefined, now)).toBe("—");
  expect(relativeTime("", now)).toBe("—");
});

test("each unit starts at its own boundary", () => {
  expect(relativeTime(ago(MINUTE - 1), now)).toBe("Just now");
  expect(relativeTime(ago(MINUTE), now)).toBe("1m ago");
  expect(relativeTime(ago(HOUR - 1), now)).toBe("59m ago");
  expect(relativeTime(ago(HOUR), now)).toBe("1h ago");
  expect(relativeTime(ago(DAY - 1), now)).toBe("23h ago");
  expect(relativeTime(ago(DAY), now)).toBe("1d ago");
  expect(relativeTime(ago(7 * DAY - 1), now)).toBe("6d ago");
});

test("a time ahead of the clock reads as just now", () => {
  expect(relativeTime(new Date(now.getTime() + HOUR), now)).toBe("Just now");
});

test("a week or older is a date, from a string as from a Date", () => {
  const old = ago(7 * DAY);
  expect(relativeTime(old, now)).toBe(
    old.toLocaleDateString(undefined, {
      day: "numeric",
      month: "short",
      year: "numeric",
    }),
  );
  expect(relativeTime(old.toISOString(), now)).toBe(relativeTime(old, now));
});
