import { afterAll, afterEach, describe, expect, mock, test } from "bun:test";

import type { SessionState } from "@repo/shell/session-state";
import { QueryClient } from "@tanstack/react-query";

import * as authClientModule from "./auth-client";
import {
  finishOAuth,
  signedOAuthQuery,
  signOutHere,
  signOutReturn,
} from "./oauth";
import { sessionQueryOptions } from "./session";

describe("the door's calls for another app", () => {
  const calls: { body: unknown; path: string; query?: unknown }[] = [];
  let result: { data?: unknown; error?: unknown } = {};
  // Better Auth's client is a proxy `spyOn` cannot patch, so the module is.
  // Module mocks outlive this file, so the real exports stay and come back.
  const actual = { ...authClientModule };
  void mock.module("./auth-client", () => ({
    ...actual,
    authClient: {
      $fetch: async (
        path: string,
        init: { body: unknown; query?: unknown },
      ) => {
        calls.push({
          body: init.body,
          path,
          ...(init.query ? { query: init.query } : {}),
        });
        return result;
      },
    },
  }));
  afterAll(() => void mock.module("./auth-client", () => actual));
  const answer = (next: typeof result) => {
    result = next;
  };

  afterEach(() => {
    calls.length = 0;
  });

  test("an app that asked for consent is given it, not sent round again", async () => {
    answer({ data: { redirect: true } });
    const query = "client_id=netbird&prompt=login+consent&sig=abc";

    expect(await finishOAuth(query)).toBeUndefined();
    expect(calls).toEqual([
      { body: { accept: true, oauth_query: query }, path: "/oauth2/consent" },
    ]);
  });

  test("any other request continues the sign-in it came from", async () => {
    answer({ data: { redirect: true } });
    // "noconsent" is one prompt, not the word consent inside another.
    const query = "client_id=netbird&prompt=noconsent&sig=abc";

    expect(await finishOAuth(query)).toBeUndefined();
    expect(calls).toEqual([
      {
        body: { oauth_query: query, postLogin: true },
        path: "/oauth2/continue",
      },
    ]);
  });

  test("a refusal is answered with a sentence to show", async () => {
    answer({ error: { message: "Client is disabled", status: 400 } });

    expect(await finishOAuth("client_id=netbird&sig=abc")).toBe(
      "Client is disabled",
    );
  });

  test("a sealed sign-out request answers the app to return to", async () => {
    const app = { name: "NetBird", url: "https://app.test/" };
    answer({ data: app });

    // Sent as it came: core holds the seal, so the door never reads it.
    expect(await signOutReturn("sealed&x=1")).toEqual(app);
    expect(calls).toEqual([
      {
        body: undefined,
        path: "/sign-out/return",
        query: { request: "sealed&x=1" },
      },
    ]);
  });

  test("an expired or forged sign-out request offers no way back", async () => {
    answer({ error: { message: "Invalid request", status: 400 } });
    expect(await signOutReturn("forged")).toBeUndefined();

    answer({ data: null });
    expect(await signOutReturn("empty")).toBeUndefined();
  });
});

describe("signedOAuthQuery", () => {
  test("is undefined on an ordinary visit", () => {
    expect(signedOAuthQuery("")).toBeUndefined();
    expect(signedOAuthQuery("?redirect=/locked-out")).toBeUndefined();
    // A signature without the list of what it signed cannot be checked.
    expect(signedOAuthQuery("?client_id=netbird&sig=abc")).toBeUndefined();
  });

  test("keeps exactly what core signed, and drops anything added after", () => {
    expect(
      signedOAuthQuery(
        "?client_id=netbird&prompt=consent&ba_param=ba_param&ba_param=client_id&ba_param=prompt&sig=abc&redirect=/elsewhere",
      ),
    ).toBe(
      "client_id=netbird&prompt=consent&ba_param=ba_param&ba_param=client_id&ba_param=prompt&sig=abc",
    );
  });
});

describe("signOutHere", () => {
  const session: SessionState = { user: { mustChangePassword: false } };
  const signedIn = () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(sessionQueryOptions.queryKey, session);
    return queryClient;
  };

  test("forgets the cached session once the sign-out lands", async () => {
    const queryClient = signedIn();
    expect(
      await signOutHere(queryClient, async () => ({ data: { success: true } })),
    ).toBeUndefined();
    // "Sign in again" reads this cache; a signed-in entry would skip the form.
    expect(queryClient.getQueryData(sessionQueryOptions.queryKey)).toBeNull();
  });

  test("keeps the session when the sign-out failed", async () => {
    const queryClient = signedIn();
    expect(
      await signOutHere(queryClient, async () => {
        throw new TypeError("Failed to fetch");
      }),
    ).toBeString();
    expect(queryClient.getQueryData(sessionQueryOptions.queryKey)).toBe(
      session,
    );
  });
});
