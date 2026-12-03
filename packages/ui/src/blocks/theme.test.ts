import { afterEach, expect, test } from "bun:test";

import { setTheme, snapshot, subscribe } from "./theme.js";

const originalWindow = globalThis.window;
const originalStorage = globalThis.localStorage;

afterEach(() => {
  globalThis.window = originalWindow;
  globalThis.localStorage = originalStorage;
});

test("a theme chosen while storage is blocked still applies, until one is saved", () => {
  globalThis.window = {
    matchMedia: () => ({ matches: false }),
  } as unknown as Window & typeof globalThis;
  const blocked = () => {
    throw new DOMException("blocked", "SecurityError");
  };
  globalThis.localStorage = {
    getItem: blocked,
    removeItem: blocked,
    setItem: blocked,
  } as unknown as Storage;

  expect(snapshot()).toBe("system light");
  setTheme("dark");
  expect(snapshot()).toBe("dark dark");
  setTheme("system");
  expect(snapshot()).toBe("system light");

  const kept = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (key: string) => kept.get(key) ?? null,
    removeItem: (key: string) => void kept.delete(key),
    setItem: (key: string, value: string) => void kept.set(key, value),
  } as unknown as Storage;
  setTheme("light");
  expect(snapshot()).toBe("light light");
  // Another tab's write is read again: nothing unsaved hides it.
  kept.set("tagaroa-theme", "dark");
  expect(snapshot()).toBe("dark dark");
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
