import { expect, setSystemTime, test } from "bun:test";

import { doorSignOut } from "./door-sign-out";

const SECRET = "door-sign-out-test-secret-32-chars!";
const RETURN = "https://vpn.example.com/signed-out";

const plugin = doorSignOut("https://auth.example.com");
const hook = plugin.hooks.after[0]!;
const unseal = plugin.endpoints.signOutReturn as unknown as (input: {
  context: { secret: string };
  query: { request: string };
}) => Promise<{ name: string; url: string }>;

const registered = {
  enableEndSession: true,
  name: "NetBird",
  postLogoutRedirectUris: [RETURN],
};

/** Better Auth's own end-session answer, run through the door's hook. */
const endSession = async ({
  answer = new Response("<html>", {
    headers: { "content-type": "text/html; charset=utf-8" },
  }),
  body = undefined as Record<string, string> | undefined,
  client = registered as Record<string, unknown> | null,
  query = {
    client_id: "netbird",
    post_logout_redirect_uri: RETURN,
    state: "abc",
  } as Record<string, string>,
} = {}): Promise<URL | undefined> => {
  const context = {
    // Found only as the module must look it up: an `oauthClient` by its
    // `clientId`, so a lookup by the wrong field finds nothing.
    adapter: {
      findOne: async (lookup: {
        model: string;
        where: { field: string; value: unknown }[];
      }) =>
        lookup.model === "oauthClient" &&
        lookup.where.some(
          ({ field, value }) => field === "clientId" && value === "netbird",
        )
          ? client
          : null,
    },
    responseHeaders: new Headers(),
    returned: answer,
    secret: SECRET,
  };
  try {
    await hook.handler({
      body,
      context,
      headers: new Headers(),
      path: "/oauth2/end-session",
      query,
    } as never);
    return undefined;
  } catch (thrown) {
    const location = (thrown as { headers?: Headers }).headers?.get("location");
    if (!location) throw thrown;
    return new URL(location);
  }
};

const sealed = async (door: URL | undefined) => {
  const request = door?.searchParams.get("request");
  if (!request) return undefined;
  return unseal({ context: { secret: SECRET }, query: { request } });
};

test("a registered return address is sealed for the door, state included", async () => {
  const door = await endSession();

  expect(door?.origin).toBe("https://auth.example.com");
  expect(door?.pathname).toBe("/sign-out");
  expect(await sealed(door)).toEqual({
    name: "NetBird",
    url: `${RETURN}?state=abc`,
  });
});

test.each([
  "https://attacker.example.com/",
  // Near misses a prefix or loose match would let through.
  `${RETURN}.evil.com`,
  `${RETURN}/`,
  `${RETURN}@evil.com`,
  "https://VPN.example.com/signed-out",
  "https://vpn.example.com:8443/signed-out",
])(
  "an address the app did not register (%s) reaches the door with nothing to return to",
  async (address) => {
    const door = await endSession({
      query: { client_id: "netbird", post_logout_redirect_uri: address },
    });

    expect(door?.pathname).toBe("/sign-out");
    expect(door?.searchParams.has("request")).toBe(false);
  },
);

test.each([
  ["is unknown", null],
  ["is disabled", { ...registered, disabled: true }],
  ["has end-session off", { ...registered, enableEndSession: false }],
])("a client that %s gets no return address", async (_case, client) => {
  const door = await endSession({ client });

  expect(door?.searchParams.has("request")).toBe(false);
});

test("a return address keeps its own query, and the state is added encoded", async () => {
  const withQuery = `${RETURN}?from=tagaroa`;
  const door = await endSession({
    client: { ...registered, postLogoutRedirectUris: [withQuery] },
    query: {
      client_id: "netbird",
      post_logout_redirect_uri: withQuery,
      state: "a&next=https://evil.example",
    },
  });

  const url = new URL((await sealed(door))!.url);
  expect(url.origin + url.pathname).toBe(RETURN);
  expect([...url.searchParams]).toEqual([
    ["from", "tagaroa"],
    ["state", "a&next=https://evil.example"],
  ]);
});

test("an empty or missing state adds nothing to the return address", async () => {
  for (const state of ["", undefined]) {
    const door = await endSession({
      query: {
        client_id: "netbird",
        post_logout_redirect_uri: RETURN,
        ...(state === undefined ? {} : { state }),
      },
    });

    expect((await sealed(door))?.url).toBe(RETURN);
  }
});

test("an end-session posted as a form is read from its body", async () => {
  const door = await endSession({
    body: {
      client_id: "netbird",
      post_logout_redirect_uri: RETURN,
      state: "xyz",
    },
    query: {},
  });

  expect(await sealed(door)).toEqual({
    name: "NetBird",
    url: `${RETURN}?state=xyz`,
  });
});

test("a client registered without a name is still named to the person", async () => {
  const door = await endSession({ client: { ...registered, name: "" } });

  expect((await sealed(door))?.name).toBe("The app");
});

test("an end-session that already redirected is left alone", async () => {
  const door = await endSession({
    answer: new Response(null, { headers: { location: RETURN }, status: 302 }),
  });

  expect(door).toBeUndefined();
});

test("a sealed request lasts ten minutes, then is refused", async () => {
  const sealedAt = new Date("2026-12-05T10:00:00Z");
  setSystemTime(sealedAt);
  try {
    const request = (await endSession())!.searchParams.get("request")!;
    const at = (seconds: number) => {
      setSystemTime(new Date(sealedAt.getTime() + seconds * 1000));
      return unseal({ context: { secret: SECRET }, query: { request } });
    };

    expect((await at(9 * 60)).url).toBe(`${RETURN}?state=abc`);
    // Past ten minutes and Better Auth's 15 seconds of clock tolerance.
    await expect(at(10 * 60 + 16)).rejects.toMatchObject({
      status: "BAD_REQUEST",
    });
  } finally {
    setSystemTime();
  }
});

test("a tampered request is refused rather than followed", async () => {
  const door = await endSession();
  const request = `${door!.searchParams.get("request")}x`;

  await expect(
    unseal({ context: { secret: SECRET }, query: { request } }),
  ).rejects.toMatchObject({ status: "BAD_REQUEST" });
});
