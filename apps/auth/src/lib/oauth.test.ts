import { describe, expect, test } from "bun:test";

import type { SessionState } from "@repo/shell/session-state";
import { QueryClient } from "@tanstack/react-query";

import { signedOAuthQuery, signOutHere } from "./oauth";
import { sessionQueryOptions } from "./session";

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
