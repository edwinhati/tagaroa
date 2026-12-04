import { describe, expect, test } from "bun:test";

import {
  focusManager,
  MutationObserver,
  onlineManager,
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  accessReviewQueueQueryOptions,
  businessAccessPolicyQueryOptions,
  businessAssignmentsQueryOptions,
} from "./business-access";
import {
  listUsersQuery,
  onboardingOutcome,
  type PeopleQuery,
  reissueKey,
  refreshPeople,
  standingOf,
  stopPageReads,
  useReissueHold,
  validatePeopleSearch,
} from "./people";

const baseQuery: PeopleQuery = {
  page: 1,
  pageSize: 25,
  role: null,
  search: "",
  slice: "all",
  sort: { direction: "asc", field: "name" },
};

const query = (over: Partial<PeopleQuery> = {}) =>
  listUsersQuery({ ...baseQuery, ...over });

describe("listUsersQuery", () => {
  test("turns a page number into an offset", () => {
    expect(query({ page: 3, pageSize: 10 })).toMatchObject({
      limit: 10,
      offset: 20,
    });
  });

  test("asks for no filter when nothing is chosen", () => {
    expect(query()).not.toHaveProperty("filterField");
    expect(query()).not.toHaveProperty("searchField");
  });

  test("searches the address when the text has an @, the name otherwise", () => {
    expect(query({ search: "jane@tagaroa.com" })).toMatchObject({
      searchField: "email",
      searchOperator: "contains",
      searchValue: "jane@tagaroa.com",
    });
    expect(query({ search: " jane " })).toMatchObject({
      searchField: "name",
      searchValue: "jane",
    });
  });

  test("the suspended slice asks only for banned accounts", () => {
    // Never `false`: an account that has never been suspended is NULL here.
    expect(query({ slice: "suspended" })).toMatchObject({
      filterField: "banned",
      filterOperator: "eq",
      filterValue: true,
    });
  });

  test("the admins slice covers every privileged role", () => {
    expect(query({ slice: "admins" })).toMatchObject({
      filterField: "role",
      filterOperator: "in",
      filterValue: ["access-reviewer", "helpdesk", "admin", "super-admin"],
    });
  });

  test("a slice keeps the one filter slot, so a role cannot also take it", () => {
    expect(query({ role: "user", slice: "admins" })).toMatchObject({
      filterValue: ["access-reviewer", "helpdesk", "admin", "super-admin"],
    });
    expect(query({ role: "user" })).toMatchObject({
      filterField: "role",
      filterOperator: "eq",
      filterValue: "user",
    });
  });
});

describe("standingOf", () => {
  const person = { banned: null } as Parameters<typeof standingOf>[0];
  const day = 24 * 60 * 60 * 1000;

  test("reads a closed account as suspended", () => {
    expect(standingOf({ ...person, banned: true })).toBe("suspended");
    expect(standingOf(person)).toBe("active");
  });

  test("a lapsed timed ban is open, because Better Auth already lets them in", () => {
    expect(
      standingOf({
        ...person,
        banExpires: new Date(Date.now() - day),
        banned: true,
      }),
    ).toBe("active");
    expect(
      standingOf({
        ...person,
        banExpires: new Date(Date.now() + day),
        banned: true,
      }),
    ).toBe("suspended");
  });
});

describe("validatePeopleSearch", () => {
  test("keeps only shareable directory state", () => {
    expect(
      validatePeopleSearch({
        page: "3",
        q: "  Ana  ",
        role: "helpdesk",
        size: "50",
        slice: "admins",
        sort: "-access",
        unsafe: "ignored",
      }),
    ).toEqual({
      page: 3,
      q: "Ana",
      role: "helpdesk",
      size: 50,
      slice: "admins",
      sort: "-access",
    });
  });

  test("drops invalid pagination, role, slice, and sort values", () => {
    // The router lays the validated search over the raw query.
    const raw = {
      page: 0,
      role: "owner",
      size: 500,
      slice: "active",
      sort: "account,access",
    };
    const search: Record<string, unknown> = {
      ...raw,
      ...validatePeopleSearch(raw),
    };
    expect(search).toEqual({});
  });

  test("degrades a stale multi-role link to its first valid role", () => {
    expect(validatePeopleSearch({ role: ["admin", "helpdesk"] })).toEqual({
      role: "admin",
    });
  });
});

describe("onboardingOutcome", () => {
  test("reads what the core service said became of the message", () => {
    expect(
      onboardingOutcome({
        onboarding: { destination: "a@example.com", queued: true },
      }),
    ).toEqual({ destination: "a@example.com", queued: true });
    expect(
      onboardingOutcome({
        onboarding: { destination: null, queued: false, reason: "No address" },
      }),
    ).toEqual({ destination: null, queued: false, reason: "No address" });
  });

  test("a service that said nothing promised nothing", () => {
    expect(onboardingOutcome(undefined)).toBeNull();
    expect(onboardingOutcome({ user: {} })).toBeNull();
    expect(onboardingOutcome({ onboarding: null })).toBeNull();
    expect(onboardingOutcome({ onboarding: { queued: "yes" } })).toBeNull();
  });

  test("drops fields of the wrong type rather than showing them", () => {
    expect(
      onboardingOutcome({
        onboarding: { destination: 42, queued: true, reason: {} },
      }),
    ).toEqual({ destination: null, queued: true });
  });
});

// Core revokes a suspended or departed person's grants in the same transaction,
// so a page that kept the old list would still call them active.
test("a change to accounts reads business access again too", async () => {
  const client = new QueryClient();
  const keys = [
    businessAssignmentsQueryOptions.queryKey,
    businessAccessPolicyQueryOptions.queryKey,
    accessReviewQueueQueryOptions.queryKey,
    ["admin", "people", "all"],
  ];
  for (const key of keys) client.setQueryData(key, []);
  client.setQueryData(["admin", "notifications"], []);

  await refreshPeople(client);

  for (const key of keys)
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  expect(client.getQueryState(["admin", "notifications"])?.isInvalidated).toBe(
    false,
  );
});

// The reissue dialog sits inside the page's own read of the person, and holds the
// only copy of the password.
describe("useReissueHold", () => {
  const hold = (client: QueryClient) => {
    let result: ReturnType<typeof useReissueHold> | undefined;
    const Probe = () => {
      result = useReissueHold();
      return null;
    };
    renderToStaticMarkup(
      createElement(QueryClientProvider, { client }, createElement(Probe)),
    );
    if (!result) throw new Error("The probe was not rendered.");
    return result;
  };

  const reissue = (client: QueryClient, mutationFn: () => Promise<string>) => {
    const observer = new MutationObserver(client, {
      gcTime: 0,
      mutationFn,
      mutationKey: reissueKey("user-1"),
    });
    return { close: observer.subscribe(() => {}), observer };
  };

  test("holds from the request until the password is dismissed", async () => {
    const client = new QueryClient();
    expect(hold(client).held).toBe(false);

    let answer = (_password: string) => {};
    const { close, observer } = reissue(
      client,
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const done = observer.mutate();
    expect(hold(client).held).toBe(true);
    await Bun.sleep(0);
    answer("shown-once");
    await done;
    expect(hold(client).held).toBe(true);

    close();
    await Bun.sleep(10);
    expect(hold(client).held).toBe(false);
  });

  test("a refused reissue holds nothing, nor does any other change", async () => {
    const client = new QueryClient();
    const { close, observer } = reissue(client, () =>
      Promise.reject(new Error("refused")),
    );
    await observer.mutate().catch(() => {});
    expect(hold(client).held).toBe(false);
    close();

    const other = new MutationObserver(client, {
      mutationFn: async () => "ok",
      mutationKey: ["admin", "other"],
    });
    await other.mutate();
    expect(hold(client).held).toBe(false);
  });

  test("the page is read again only once the password is dismissed", async () => {
    const client = new QueryClient();
    client.mount();
    const { close, observer } = reissue(client, async () => "shown-once");
    await observer.mutate();
    client.setQueryData(["admin", "people", "user-1"], "person");
    let reads = 0;
    const options = () => ({
      queryFn: async () => {
        reads += 1;
        throw new Error("unavailable");
      },
      queryKey: ["admin", "people", "user-1"],
      refetchOnMount: false,
      retry: false,
      ...hold(client).reads,
    });
    const page = new QueryObserver(client, options());
    const leave = page.subscribe(() => {});
    const comeBack = async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await Bun.sleep(10);
    };
    try {
      await comeBack();
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
      // As another change on the page, finishing late, asks for it.
      await refreshPeople(client);
      expect(reads).toBe(0);
      expect(page.getCurrentResult().isError).toBe(false);

      close();
      await Bun.sleep(10);
      page.setOptions(options());
      await Bun.sleep(10);
      expect(reads).toBe(1);
    } finally {
      leave();
      client.unmount();
      focusManager.setFocused(undefined);
    }
  });

  test("a page with nothing to show yet is still read", async () => {
    const client = new QueryClient();
    const { close, observer } = reissue(client, async () => "shown-once");
    await observer.mutate();
    const page = new QueryObserver(client, {
      queryFn: async () => "person",
      queryKey: ["admin", "people", "user-2"],
      ...hold(client).reads,
    });
    const leave = page.subscribe(() => {});
    await Bun.sleep(10);
    expect(page.getCurrentResult().data).toBe("person");
    leave();
    close();
  });

  test("a read already running does not replace the page, and no other is stopped", async () => {
    const client = new QueryClient();
    const queryKeys = [
      ["admin", "people", "user-1"],
      ["admin", "people", "page", {}],
      ["admin", "people", "user-1", "sessions"],
    ];
    const answers: (() => void)[] = [];
    const reads = queryKeys.map((queryKey) => {
      client.setQueryData(queryKey, "before");
      return client
        .fetchQuery({
          queryFn: () =>
            new Promise<string>((resolve) => {
              answers.push(() => resolve("after"));
            }),
          queryKey,
        })
        .catch(() => {});
    });
    await Bun.sleep(0);
    await stopPageReads(client, "user-1");
    for (const answer of answers) answer();
    await Promise.all(reads);
    expect(queryKeys.map((queryKey) => client.getQueryData(queryKey))).toEqual([
      "before",
      "before",
      "after",
    ]);
  });
});
