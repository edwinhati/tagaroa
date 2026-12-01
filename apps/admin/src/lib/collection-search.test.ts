import { expect, test } from "bun:test";

import {
  collectionRequest,
  facetOptions,
  facetValues,
  parseCollectionSearch,
} from "./collection-search";
import {
  DELIVERY_FACETS,
  type DeliverySearch,
  SUPPRESSION_FACETS,
  type SuppressionSearch,
  validateDeliverySearch,
  validateSuppressionSearch,
} from "./notifications";

test("keeps only the collection state the core service accepts", () => {
  expect(
    parseCollectionSearch(
      { page: "2", q: "  ada ", size: "50", sort: "-createdAt,key" },
      ["createdAt", "key"],
    ),
  ).toEqual({ page: 2, q: "ada", size: 50, sort: "-createdAt,key" });
  expect(
    parseCollectionSearch({ page: "1", size: "25", sort: "createdAt,email" }, [
      "createdAt",
    ]),
  ).toEqual({});
});

test("a query the router parsed as a number is still a search, and bad pages and sorts are dropped", () => {
  expect(parseCollectionSearch({ q: 2024 }, [])).toMatchObject({ q: "2024" });
  expect(
    parseCollectionSearch({ page: "2.5", size: "1000", sort: "key,,-" }, [
      "key",
    ]),
  ).toEqual({
    page: undefined,
    q: undefined,
    size: undefined,
    sort: undefined,
  });
  expect(parseCollectionSearch({ q: "x".repeat(250) }, []).q).toHaveLength(200);
});

test("a page core would not honour is dropped, so the table and the rows agree", () => {
  // Core answers an unsafe page with page 1; kept here, the table would show
  // page 1e21 over page one's rows, and Previous (1e21 - 1 === 1e21) goes nowhere.
  for (const page of ["1e21", "9007199254740993", String(2 ** 53)])
    expect(parseCollectionSearch({ page }, []).page).toBeUndefined();
  expect(
    parseCollectionSearch({ page: String(Number.MAX_SAFE_INTEGER) }, []).page,
  ).toBe(Number.MAX_SAFE_INTEGER);
});

test("every known facet value is offered, counted zero when no bucket names it", () => {
  expect(
    facetOptions(
      [
        { count: 3, value: "failed" },
        { count: 9, value: "unknown" },
      ],
      ["failed", "sent"],
      (value) => value.toUpperCase(),
    ),
  ).toEqual([
    { count: 3, label: "FAILED", value: "failed" },
    { count: 0, label: "SENT", value: "sent" },
  ]);
  expect(facetOptions(undefined, ["sent"], String)).toEqual([
    { count: 0, label: "sent", value: "sent" },
  ]);
});

test("a request carries the page, sort, search and every chosen facet value", () => {
  expect(
    collectionRequest(
      "/api/notifications/messages",
      {
        channel: ["sms"],
        page: 3,
        q: "ada lovelace",
        size: 50,
        sort: "-createdAt",
        status: ["failed", "sent"],
      },
      DELIVERY_FACETS,
    ),
  ).toBe(
    "/api/notifications/messages?limit=50&page=3&sort=-createdAt&q=ada+lovelace&channel=sms&status=failed&status=sent",
  );
});

test("a facet keeps the values the service knows, and none is no filter", () => {
  expect(facetValues(["failed", " sent", "lost"], ["failed", "sent"])).toEqual([
    "failed",
    "sent",
  ]);
  expect(facetValues("lost", ["failed"])).toBeUndefined();
});

test("what the router hands the page carries nothing the service would refuse", () => {
  // The router lays the validated search over the raw query.
  const raw = { page: "0", ref: "abc", sort: "email", status: "lost", x: 1 };
  const search = { ...raw, ...validateDeliverySearch(raw) } as DeliverySearch;

  expect(
    collectionRequest("/api/notifications/messages", search, DELIVERY_FACETS),
  ).toBe("/api/notifications/messages?limit=25&page=1");
});

test("the suppression list keeps its own sorts and facets, not the message log's", () => {
  // Core refuses a sort or facet value it does not know with a 400, and the
  // two logs sort and filter by different fields.
  const raw = {
    channel: ["sms", "fax"],
    reason: "bounced",
    sort: "-reason",
    status: "failed",
  };
  const search = {
    ...raw,
    ...validateSuppressionSearch(raw),
  } as SuppressionSearch;
  expect(
    collectionRequest(
      "/api/notifications/suppressions",
      search,
      SUPPRESSION_FACETS,
    ),
  ).toBe(
    "/api/notifications/suppressions?limit=25&page=1&sort=-reason&channel=sms&reason=bounced",
  );

  // `status` sorts messages, not suppressions; `lost` is no reason.
  expect(
    validateSuppressionSearch({ reason: "lost", sort: "status" }),
  ).toMatchObject({ reason: undefined, sort: undefined });
});
