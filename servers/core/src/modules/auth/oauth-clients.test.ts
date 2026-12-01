import { expect, test } from "bun:test";

import { makeSignature } from "better-auth/crypto";

import type { Auth } from "./auth";
import { registerOAuthClient } from "./oauth-clients";

const SECRET = "oauth-clients-test-secret-32-chars!";

/** An `Auth` that records the owner session it is handed and what it is asked. */
const fakeAuth = (create: (input: unknown) => Promise<unknown>) => {
  const deleted: string[] = [];
  const calls: { body: Record<string, unknown>; cookie: string | null }[] = [];
  const auth = {
    $context: Promise.resolve({
      authCookies: { sessionToken: { name: "__Host-tagaroa.session_token" } },
      internalAdapter: {
        createSession: async (userId: string) => ({ token: `t-${userId}` }),
        deleteSession: async (token: string) => {
          deleted.push(token);
        },
      },
      secret: SECRET,
    }),
    api: {
      adminCreateOAuthClient: (input: {
        body: Record<string, unknown>;
        headers: Headers;
      }) => {
        calls.push({ body: input.body, cookie: input.headers.get("cookie") });
        return create(input);
      },
    },
  } as unknown as Auth;
  return { auth, calls, deleted };
};

test("registers as the owner with a signed session cookie, then ends that session", async () => {
  const { auth, calls, deleted } = fakeAuth(async () => ({ client_id: "c1" }));

  const client = await registerOAuthClient(auth, "owner", "NetBird", [
    "https://vpn.example.com/callback",
  ]);

  expect(client as unknown).toEqual({ client_id: "c1" });
  expect(calls[0]!.cookie).toBe(
    `__Host-tagaroa.session_token=t-owner.${await makeSignature("t-owner", SECRET)}`,
  );
  expect(calls[0]!.body).toMatchObject({
    client_name: "NetBird",
    enable_end_session: true,
    redirect_uris: ["https://vpn.example.com/callback"],
  });
  // No return addresses means none sent, not an empty list.
  expect(calls[0]!.body).not.toHaveProperty("post_logout_redirect_uris");
  expect(deleted).toEqual(["t-owner"]);
});

test("passes the sign-out return addresses when the app has them", async () => {
  const { auth, calls } = fakeAuth(async () => ({}));

  await registerOAuthClient(
    auth,
    "owner",
    "NetBird",
    ["https://vpn.example.com/callback"],
    ["https://vpn.example.com/logout/callback"],
  );

  expect(calls[0]!.body.post_logout_redirect_uris).toEqual([
    "https://vpn.example.com/logout/callback",
  ]);
});

// The owner's session is a live super-admin credential minted for one call;
// a refused registration must not leave it behind.
test("a refused registration still ends the owner's session", async () => {
  const { auth, deleted } = fakeAuth(() =>
    Promise.reject(new Error("redirect_uris invalid")),
  );

  await expect(
    registerOAuthClient(auth, "owner", "NetBird", ["not a url"]),
  ).rejects.toThrow("redirect_uris invalid");
  expect(deleted).toEqual(["t-owner"]);
});
