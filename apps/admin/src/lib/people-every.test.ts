import { afterAll, expect, mock, test } from "bun:test";

import { QueryClient } from "@tanstack/react-query";

import type { Person } from "./people";

const person = (index: number) =>
  ({
    createdAt: new Date(0),
    email: `p${index}@tagaroa.test`,
    emailVerified: true,
    id: `user-${index}`,
    name: `Person ${index}`,
  }) satisfies Person;

type Page = {
  limit: number;
  offset: number;
  sortBy?: string;
  sortDirection?: string;
};
type Answer = { data?: unknown; error?: { message?: string } | null };

let listUsers = mock((_page: Page): Answer => ({}));

// Better Auth's client is a proxy that cannot be stubbed in place. A module mock
// lasts for the whole Bun process, so the real one goes back after this file.
const real = { ...(await import("@repo/shell/auth-client")) };
afterAll(() => void mock.module("@repo/shell/auth-client", () => real));
void mock.module("@repo/shell/auth-client", () => ({
  authClient: {
    admin: {
      listUsers: async ({ query }: { query: Page }) => listUsers(query),
    },
  },
}));
const { everyPersonQueryOptions } = await import("./people");

/** `listUsers`, answering each `limit`/`offset` from `answer`. */
function stub(answer: (page: Page) => Answer) {
  // Past ten pages it throws, so a loop that never ends fails instead of hanging.
  listUsers = mock((page: Page) => {
    if (listUsers.mock.calls.length > 10)
      throw new Error("read more than ten pages");
    return answer(page);
  });
}

/** A group of `count` accounts, with `total` unless told to leave it out. */
const group =
  (count: number, { total = true } = {}) =>
  ({ limit, offset }: Page): Answer => ({
    data: {
      users: Array.from(
        { length: Math.max(0, Math.min(limit, count - offset)) },
        (_, index) => person(offset + index),
      ),
      ...(total ? { total: count } : {}),
    },
    error: null,
  });

const offsets = () => listUsers.mock.calls.map(([page]) => page.offset);

const readEveryone = () =>
  new QueryClient().fetchQuery(everyPersonQueryOptions);

test("reads every page, and stops at the short one", async () => {
  stub(group(230));
  const people = await readEveryone();
  expect(people).toHaveLength(230);
  expect(new Set(people.map((p) => p.id)).size).toBe(230);
  expect(offsets()).toEqual([0, 100, 200]);
});

test("every page is read in one unique order, so offsets neither repeat nor skip anyone", async () => {
  stub(group(230));
  await readEveryone();
  for (const [page] of listUsers.mock.calls) {
    expect(page.sortBy).toBe("id");
    expect(page.sortDirection).toBe("asc");
  }
});

test("a last page that is full stops on the total, without asking for an empty one", async () => {
  stub(group(200));
  expect(await readEveryone()).toHaveLength(200);
  expect(offsets()).toEqual([0, 100]);
});

test("without a total it reads on until a page comes back short", async () => {
  stub(group(200, { total: false }));
  expect(await readEveryone()).toHaveLength(200);
  expect(offsets()).toEqual([0, 100, 200]);
});

test("nobody at all is one request and an empty list", async () => {
  stub(group(0));
  expect(await readEveryone()).toEqual([]);
  expect(offsets()).toEqual([0]);
});

test("a page that fails fails the whole read rather than answering part of the group", async () => {
  const first = group(150);
  stub((page) =>
    page.offset === 0
      ? first(page)
      : { error: { message: "Database unavailable" } },
  );
  await expect(readEveryone()).rejects.toThrow("Database unavailable");
  expect(offsets()).toEqual([0, 100]);
});

test("no answer says what could not be read, not the browser's words", async () => {
  stub(() => {
    throw new TypeError("Failed to fetch");
  });
  await expect(readEveryone()).rejects.toThrow(
    "Could not read the group's accounts.",
  );
});
