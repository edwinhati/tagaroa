import { afterEach, expect, test } from "bun:test";

import { subscribe } from "./theme.js";

const originalWindow = globalThis.window;

afterEach(() => {
  globalThis.window = originalWindow;
});

test("each colour-scheme change reaches a subscriber once, and none after the last unsubscribe", () => {
  // As browsers do: every `matchMedia` call answers a new list.
  const queries: EventTarget[] = [];
  globalThis.window = Object.assign(new EventTarget(), {
    matchMedia: () => {
      const query = new EventTarget();
      queries.push(query);
      return query;
    },
  }) as unknown as Window & typeof globalThis;
  let calls = 0;
  const changes = () => {
    calls = 0;
    for (const query of queries) query.dispatchEvent(new Event("change"));
    return calls;
  };
  const listener = () => void calls++;

  // The last subscriber leaves and a new one arrives, as on a remount.
  subscribe(listener)();
  const unsubscribe = subscribe(listener);
  expect(changes()).toBe(1);

  unsubscribe();
  expect(changes()).toBe(0);
});
