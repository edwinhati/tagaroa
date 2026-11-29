import { afterEach, expect, test } from "bun:test";

import { subscribe } from "./theme.js";

const originalWindow = globalThis.window;

afterEach(() => {
  globalThis.window = originalWindow;
});

test("the last unsubscribe stops listening to the colour-scheme query", () => {
  // As browsers do: every `matchMedia` call answers a new list.
  const queries: EventTarget[] = [];
  const listening = () =>
    queries.filter((query) => (query as { count?: number }).count).length;
  globalThis.window = Object.assign(new EventTarget(), {
    matchMedia: () => {
      const query = new EventTarget() as EventTarget & { count: number };
      query.count = 0;
      query.addEventListener = () => void query.count++;
      query.removeEventListener = () => void query.count--;
      queries.push(query);
      return query;
    },
  }) as unknown as Window & typeof globalThis;

  const first = subscribe(() => undefined);
  const second = subscribe(() => undefined);
  expect(listening()).toBe(1);

  first();
  expect(listening()).toBe(1);
  second();
  expect(listening()).toBe(0);
});
