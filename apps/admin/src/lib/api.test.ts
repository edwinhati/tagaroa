import { describe, expect, spyOn, test } from "bun:test";

import { type Collection } from "@repo/contracts";
import { AUTH_URL, CORE_URL } from "@repo/shell/urls";
import { toast } from "@repo/ui/components/toast";

import {
  AdminApiError,
  announce,
  coreMutationDocument,
  coreReadCollection,
  coreReadDocument,
  exhaustNested,
  write,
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

describe("a request with no answer", () => {
  const lostFetch = () =>
    spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(() => Promise.reject(new TypeError("Failed to fetch")), {
        preconnect: globalThis.fetch.preconnect,
      }),
    );

  test("fails with the caller's sentence, not the browser's words", async () => {
    const fetcher = lostFetch();
    try {
      for (const call of [
        coreReadDocument("/api/x", "Could not read x."),
        coreMutationDocument("/api/x", "POST", {}, "Could not read x."),
        write(
          () => Promise.reject(new TypeError("Failed to fetch")),
          "Could not read x.",
        ),
      ]) {
        const error = await call.catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(AdminApiError);
        expect(error).toMatchObject({
          message: "Could not read x.",
          status: 0,
        });
      }
    } finally {
      fetcher.mockRestore();
    }
  });

  test("a read the page gave up on stays an abort", async () => {
    const fetcher = lostFetch();
    try {
      await expect(
        coreReadDocument("/api/x", "Could not read x.", AbortSignal.abort()),
      ).rejects.toThrow("Failed to fetch");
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

describe("write", () => {
  test("a refusal better-auth resolves with is thrown, code and status kept", async () => {
    const refused = await write(
      async () => ({
        data: null,
        error: {
          code: "SESSION_NOT_FRESH",
          message: "Sign in again.",
          status: 403,
        },
      }),
      "It was not saved.",
    ).catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(AdminApiError);
    expect(refused).toMatchObject({
      code: "SESSION_NOT_FRESH",
      message: "Sign in again.",
      status: 403,
    });
  });

  test("a refusal with nothing to say gets the caller's sentence", async () => {
    const refused = write(async () => ({ error: {} }), "It was not saved.");

    expect(refused).rejects.toMatchObject({
      code: undefined,
      message: "It was not saved.",
      status: 0,
    });
  });

  test("an accepted write answers its data", async () => {
    expect(
      await write(async () => ({ data: "saved", error: null }), "Not saved."),
    ).toBe("saved");
  });
});

describe("announce.failed", () => {
  const failed = (error: Error) => {
    const added = spyOn(toast, "add").mockReturnValue("toast");
    const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
    const visited: string[] = [];
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: {
          assign: (url: URL) => visited.push(String(url)),
          href: "http://admin.test/identity-access/people?q=ana",
        },
      },
    });
    try {
      announce.failed(error);
      return { toasts: added.mock.calls.map(([options]) => options), visited };
    } finally {
      added.mockRestore();
      if (previous) Object.defineProperty(globalThis, "window", previous);
      else Reflect.deleteProperty(globalThis, "window");
    }
  };

  test("a stale sign-in goes to re-authenticate and back to this page", () => {
    const { toasts, visited } = failed(
      new AdminApiError("Sign in again.", "SESSION_NOT_FRESH", 403),
    );

    expect(toasts).toEqual([]);
    expect(visited).toHaveLength(1);
    const target = new URL(visited[0]!);
    expect(target.origin).toBe(new URL(AUTH_URL).origin);
    expect(target.pathname).toBe("/reauth");
    expect(target.searchParams.get("redirect")).toBe(
      "http://admin.test/identity-access/people?q=ana",
    );
  });

  test("any other failure is said out loud and stays on the page", () => {
    for (const error of [
      new AdminApiError("Not allowed.", "ACCESS_DENIED", 403),
      new Error("Not allowed."),
    ]) {
      const { toasts, visited } = failed(error);
      expect(visited).toEqual([]);
      expect(toasts).toEqual([
        {
          description: "Not allowed.",
          title: "That did not happen",
          type: "error",
        },
      ]);
    }
  });
});
