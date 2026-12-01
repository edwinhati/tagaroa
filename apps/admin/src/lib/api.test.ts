import { describe, expect, spyOn, test } from "bun:test";

import { type Collection } from "@repo/contracts";
import { CORE_URL } from "@repo/shell/urls";

import {
  AdminApiError,
  coreMutationDocument,
  coreReadCollection,
  coreReadDocument,
  exhaustNested,
} from "./api";

/** Answers every fetch with `response` and records what was asked. */
function stubFetch(response: Response) {
  return spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(async () => response, {
      preconnect: globalThis.fetch.preconnect,
    }),
  );
}

/**
 * Answers each path with its own JSON body; anything else is a 404. Past ten
 * requests it throws, so a read that loops fails instead of hanging the run.
 */
function stubPages(pages: Record<string, unknown>) {
  let calls = 0;
  return spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      async (input: string | URL | Request) => {
        if (++calls > 10) throw new Error("fetched more than ten pages");
        const path = String(input).slice(CORE_URL.length);
        return path in pages
          ? Response.json(pages[path])
          : new Response(null, { status: 404 });
      },
      { preconnect: globalThis.fetch.preconnect },
    ),
  );
}

const page = (data: string[], next?: string): Collection<string> => ({
  data,
  links: {
    first: "/items?page=1",
    last: "/items?page=9",
    self: "/items?page=1",
    ...(next ? { next } : {}),
  },
  meta: {
    hasNext: Boolean(next),
    hasPrevious: false,
    limit: 25,
    offset: 0,
    page: 1,
    total: 99,
    totalPages: 9,
  },
});

describe("coreReadDocument", () => {
  test("a failed read says what could not be loaded, not the server's words", async () => {
    const fetcher = stubFetch(
      Response.json(
        { code: "FORBIDDEN", message: "Internal detail." },
        { status: 403 },
      ),
    );
    try {
      const error = await coreReadDocument("/api/x", "Could not read x.").catch(
        (caught: unknown) => caught,
      );
      expect(error).toMatchObject({
        code: "FORBIDDEN",
        message: "Could not read x.",
        status: 403,
      });
    } finally {
      fetcher.mockRestore();
    }
  });
});

describe("coreReadCollection", () => {
  test("follows next links to the end and counts what it gathered", async () => {
    const fetcher = stubPages({
      "/items": page(["a", "b"], "/items?page=2"),
      "/items?page=2": page(["c"], "/items?page=3"),
      "/items?page=3": page(["d"]),
    });
    try {
      const collection = await coreReadCollection<string>("/items", "Failed");
      expect(collection.data).toEqual(["a", "b", "c", "d"]);
      expect(collection.meta.total).toBe(4);
      expect(fetcher).toHaveBeenCalledTimes(3);
    } finally {
      fetcher.mockRestore();
    }
  });

  test("stops when a next link comes round again", async () => {
    const fetcher = stubPages({
      "/items": page(["a"], "/items?page=2"),
      "/items?page=2": page(["b"], "/items?page=2"),
    });
    try {
      const collection = await coreReadCollection<string>("/items", "Failed");
      expect(collection.data).toEqual(["a", "b"]);
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally {
      fetcher.mockRestore();
    }
  });

  test("a later page that fails rejects the whole read", async () => {
    const fetcher = stubPages({ "/items": page(["a"], "/items?page=2") });
    try {
      await expect(
        coreReadCollection("/items", "Could not read items."),
      ).rejects.toMatchObject({
        message: "Could not read items.",
        status: 404,
      });
    } finally {
      fetcher.mockRestore();
    }
  });
});

describe("exhaustNested", () => {
  test("reads a nested collection's later pages from the documents they live in", async () => {
    const fetcher = stubPages({
      "/doc?teamsPage=2": { data: { teams: page(["t2"], "/doc?teamsPage=3") } },
      "/doc?teamsPage=3": { data: { teams: page(["t3"]) } },
    });
    try {
      const teams = await exhaustNested(
        { teams: page(["t1"], "/doc?teamsPage=2") },
        (document) => document.teams,
        "Failed",
      );
      expect(teams).toEqual(["t1", "t2", "t3"]);
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally {
      fetcher.mockRestore();
    }
  });

  test("stops when a nested next link comes round again", async () => {
    const fetcher = stubPages({
      "/doc?teamsPage=2": { data: { teams: page(["t2"], "/doc?teamsPage=2") } },
    });
    try {
      const teams = await exhaustNested(
        { teams: page(["t1"], "/doc?teamsPage=2") },
        (document) => document.teams,
        "Failed",
      );
      expect(teams).toEqual(["t1", "t2"]);
      expect(fetcher).toHaveBeenCalledTimes(1);
    } finally {
      fetcher.mockRestore();
    }
  });

  test("a single page needs no request", async () => {
    const fetcher = stubPages({});
    try {
      await expect(
        exhaustNested({ teams: page(["t1"]) }, (d) => d.teams, "Failed"),
      ).resolves.toEqual(["t1"]);
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      fetcher.mockRestore();
    }
  });
});

describe("coreMutationDocument", () => {
  test("sends a JSON body and returns the document's data", async () => {
    const fetcher = stubFetch(Response.json({ data: { id: "r1" } }));
    try {
      await expect(
        coreMutationDocument("/api/roles", "POST", { name: "Ops" }, "Failed"),
      ).resolves.toEqual({ id: "r1" });
      const [url, init] = fetcher.mock.calls[0]!;
      expect(url).toBe(`${CORE_URL}/api/roles`);
      expect(init).toMatchObject({
        body: JSON.stringify({ name: "Ops" }),
        credentials: "include",
        headers: { "content-type": "application/json" },
        method: "POST",
      });
    } finally {
      fetcher.mockRestore();
    }
  });

  test("a bodiless call sends no body and no content type", async () => {
    const fetcher = stubFetch(Response.json({ data: { removed: true } }));
    try {
      await coreMutationDocument(
        "/api/roles/r1",
        "DELETE",
        undefined,
        "Failed",
      );
      const init = fetcher.mock.calls[0]![1]!;
      expect(init).not.toHaveProperty("body");
      expect(init.headers).toBeUndefined();
      expect(init.method).toBe("DELETE");
    } finally {
      fetcher.mockRestore();
    }
  });

  test("a refusal carries the server's message, code, and status", async () => {
    const fetcher = stubFetch(
      Response.json(
        { code: "MFA_REQUIRED", message: "Verify again." },
        { status: 403 },
      ),
    );
    try {
      const error = await coreMutationDocument(
        "/api/roles",
        "POST",
        {},
        "Failed",
      ).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(AdminApiError);
      expect(error).toMatchObject({
        code: "MFA_REQUIRED",
        message: "Verify again.",
        status: 403,
      });
    } finally {
      fetcher.mockRestore();
    }
  });

  test("a refusal without a JSON body falls back to the caller's sentence", async () => {
    const fetcher = stubFetch(new Response("Bad gateway", { status: 502 }));
    try {
      const error = await coreMutationDocument(
        "/api/roles",
        "PATCH",
        {},
        "Couldn't save the role.",
      ).catch((caught: unknown) => caught);
      expect(error).toMatchObject({
        code: undefined,
        message: "Couldn't save the role.",
        status: 502,
      });
    } finally {
      fetcher.mockRestore();
    }
  });
});
