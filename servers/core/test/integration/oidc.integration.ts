import { describe, expect, test } from "bun:test";

import { AuthService } from "@thallesp/nestjs-better-auth";

import type { Auth } from "../../src/modules/auth/auth";
import { registerOAuthClient } from "../../src/modules/auth/oauth-clients";
import {
  DATABASE,
  type Database,
} from "../../src/platform/database/database.module";
import { testEnv } from "../database";
import {
  adminCookie,
  app,
  cookieJar,
  issueAccount,
  request,
  serveCore,
  sessionUserId,
} from "./harness";

serveCore();

const issuer = `${testEnv.BETTER_AUTH_URL}/api/auth`;
const redirectUri = "https://vpn.example/oauth2/callback";
const logoutUri = "https://vpn.example/oauth2/logout/callback";

const register = async () => {
  const owner = await sessionUserId(await adminCookie("super-admin"));
  const auth = app.get<AuthService<Auth>>(AuthService).instance;
  return registerOAuthClient(
    auth,
    owner,
    "NetBird",
    [redirectUri],
    [logoutUri],
  );
};

/** A browser navigation, so Better Auth answers with a redirect, not JSON. */
const authorize = (
  clientId: string,
  cookie = "",
  extra = "",
  scope = "openid+profile+email",
) =>
  request(
    `/api/auth/oauth2/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${scope}&state=s1${extra}`,
    { headers: { accept: "text/html", cookie }, redirect: "manual" },
  );

const tokenRequest = (
  client: { client_id: string; client_secret?: string },
  body: Record<string, string>,
) =>
  request("/api/auth/oauth2/token", {
    method: "POST",
    headers: {
      authorization: `Basic ${btoa(`${client.client_id}:${client.client_secret}`)}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(body),
  });

const signedIn = async (mustChangePassword: boolean) => {
  const employee = await issueAccount("Temporary-Password-1234");
  await app.get<Database>(DATABASE).$client`
    update auth."user" set must_change_password = ${mustChangePassword}
    where email = ${employee.email}`;
  const jar = cookieJar();
  expect((await jar.post("/api/auth/sign-in/email", employee)).status).toBe(
    200,
  );
  return { ...employee, jar };
};

const oauthQuery = (location: string) => new URL(location).search.slice(1);

describe("Tagaroa as an OIDC provider", () => {
  test("publishes discovery under the issuer, signing with RS256", async () => {
    const response = await request(
      "/api/auth/.well-known/openid-configuration",
    );
    expect(response.status).toBe(200);
    const metadata = await response.json();
    expect(metadata.issuer).toBe(issuer);
    expect(metadata.authorization_endpoint).toBe(`${issuer}/oauth2/authorize`);
    expect(metadata.id_token_signing_alg_values_supported).toContain("RS256");
  });

  test("sends someone without a session to the door, and signs them in there", async () => {
    const client = await register();
    const toDoor = await authorize(client.client_id);
    expect(toDoor.status).toBe(302);
    const door = new URL(toDoor.headers.get("location")!);
    expect(door.origin).toBe(new URL(testEnv.SIGN_IN_URL).origin);
    expect(door.searchParams.get("sig")).toBeTruthy();

    // The door signs the person in, then continues the request it was handed.
    const employee = await signedIn(false);
    const continued = await request("/api/auth/oauth2/continue", {
      method: "POST",
      headers: { cookie: employee.jar.header() },
      body: JSON.stringify({
        postLogin: true,
        oauth_query: oauthQuery(door.href),
      }),
    });
    expect(continued.status).toBe(200);
    const { url } = await continued.json();
    const callback = new URL(url);
    expect(`${callback.origin}${callback.pathname}`).toBe(redirectUri);
    expect(callback.searchParams.get("state")).toBe("s1");

    const token = await request("/api/auth/oauth2/token", {
      method: "POST",
      headers: {
        authorization: `Basic ${btoa(`${client.client_id}:${client.client_secret}`)}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        code: callback.searchParams.get("code")!,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
      }),
    });
    expect(token.status).toBe(200);
    const { id_token } = await token.json();
    const [header, payload] = (id_token as string)
      .split(".")
      .slice(0, 2)
      .map((part) => JSON.parse(Buffer.from(part, "base64url").toString()));
    expect(header.alg).toBe("RS256");
    expect(payload).toMatchObject({
      aud: client.client_id,
      email: employee.email,
      iss: issuer,
    });
  });

  test("holds someone the apps would not admit until the door has onboarded them", async () => {
    const client = await register();
    const employee = await signedIn(true);
    const held = await authorize(client.client_id, employee.jar.header());
    expect(held.status).toBe(302);
    const door = held.headers.get("location")!;
    expect(new URL(door).origin).toBe(new URL(testEnv.SIGN_IN_URL).origin);

    const tooSoon = await request("/api/auth/oauth2/continue", {
      method: "POST",
      headers: { cookie: employee.jar.header() },
      body: JSON.stringify({ postLogin: true, oauth_query: oauthQuery(door) }),
    });
    expect(new URL((await tooSoon.json()).url).origin).toBe(
      new URL(testEnv.SIGN_IN_URL).origin,
    );
  });

  test("the door accepts consent when the client asks for it", async () => {
    const client = await register();
    const employee = await signedIn(false);
    const asked = await authorize(
      client.client_id,
      employee.jar.header(),
      "&prompt=consent",
    );
    const door = asked.headers.get("location")!;
    expect(new URL(door).origin).toBe(new URL(testEnv.SIGN_IN_URL).origin);

    const accepted = await request("/api/auth/oauth2/consent", {
      method: "POST",
      headers: { cookie: employee.jar.header() },
      body: JSON.stringify({ accept: true, oauth_query: oauthQuery(door) }),
    });
    expect(accepted.status).toBe(200);
    expect((await accepted.json()).url).toStartWith(`${redirectUri}?code=`);
  });

  /**
   * NetBird's grant, with `offline_access`: a refresh token that outlives the
   * door session it was issued in.
   */
  const offlineGrant = async () => {
    const client = await register();
    const employee = await signedIn(false);
    const asked = await authorize(
      client.client_id,
      employee.jar.header(),
      // Dex sends a nonce, which `offline_access` requires without PKCE.
      "&prompt=consent&nonce=n1",
      "openid+profile+email+offline_access",
    );
    const accepted = await request("/api/auth/oauth2/consent", {
      method: "POST",
      headers: { cookie: employee.jar.header() },
      body: JSON.stringify({
        accept: true,
        oauth_query: oauthQuery(asked.headers.get("location")!),
      }),
    });
    const code = new URL((await accepted.json()).url).searchParams.get("code")!;
    const token = await tokenRequest(client, {
      code,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
    });
    expect(token.status).toBe(200);
    const { refresh_token } = await token.json();
    expect(refresh_token).toBeString();
    const userId = await sessionUserId(employee.jar.header());
    const refresh = () =>
      tokenRequest(client, { grant_type: "refresh_token", refresh_token });
    return { refresh, userId };
  };

  test("a suspended person's app grant stops refreshing", async () => {
    const grant = await offlineGrant();
    const banned = await request("/api/auth/admin/ban-user", {
      method: "POST",
      headers: { cookie: await adminCookie() },
      body: JSON.stringify({ userId: grant.userId, banReason: "Suspended" }),
    });
    expect(banned.status).toBe(200);
    expect((await grant.refresh()).status).toBe(400);
  });

  test("an offboarded person's app grant stops refreshing", async () => {
    const grant = await offlineGrant();
    const offboarded = await request(
      `/api/auth-management/users/${grant.userId}/offboard`,
      {
        method: "POST",
        headers: { cookie: await adminCookie() },
        body: JSON.stringify({ reason: "Left the company; case OFF-1" }),
      },
    );
    expect(offboarded.status).toBe(201);
    expect((await grant.refresh()).status).toBe(400);
  });

  test("a reissued password ends the person's app grant", async () => {
    const grant = await offlineGrant();
    const reissued = await request("/api/auth/admin/set-user-password", {
      method: "POST",
      headers: { cookie: await adminCookie() },
      body: JSON.stringify({
        userId: grant.userId,
        newPassword: "Reissued-Password-5678",
      }),
    });
    expect(reissued.status).toBe(200);
    expect((await grant.refresh()).status).toBe(400);
  });

  test("an approved factor recovery ends the person's app grant", async () => {
    const grant = await offlineGrant();
    await app.get<Database>(DATABASE).$client`
      update auth."user" set two_factor_enabled = true where id = ${grant.userId}`;
    const requested = await request(
      `/api/auth-management/users/${grant.userId}/factor-recovery`,
      {
        method: "POST",
        headers: { cookie: await adminCookie("helpdesk") },
        body: JSON.stringify({
          identityVerified: true,
          reason: "Lost every factor; case REC-1",
          evidence: "Callback to the number on file; case REC-1",
        }),
      },
    );
    expect(requested.status).toBe(201);
    const approved = await request(
      `/api/auth-management/recoveries/${(await requested.json()).data.id}/approve`,
      {
        method: "POST",
        headers: { cookie: await adminCookie("super-admin") },
        body: JSON.stringify({
          identityVerified: true,
          evidence: "Confirmed with their manager; case REC-1",
        }),
      },
    );
    expect(approved.status).toBe(201);
    expect((await grant.refresh()).status).toBe(400);
  });

  test("sends a sign-out it cannot tie to the session to the door, sealed with the app's return address", async () => {
    const client = await register();
    const employee = await signedIn(false);
    // NetBird's Dex sends its client ID and callback, without an id_token_hint,
    // so Better Auth would ask for a confirmation of its own.
    const asked = await endSession(
      client.client_id,
      logoutUri,
      employee.jar.header(),
    );
    expect(asked.status).toBe(302);
    const door = new URL(asked.headers.get("location")!);
    expect(door.origin).toBe(new URL(testEnv.SIGN_IN_URL).origin);
    expect(door.pathname).toBe("/sign-out");

    const sealed = door.searchParams.get("request")!;
    const opened = await request(
      `/api/auth/sign-out/return?request=${encodeURIComponent(sealed)}`,
    );
    expect(opened.status).toBe(200);
    expect(await opened.json()).toEqual({
      name: "NetBird",
      url: `${logoutUri}?state=s1`,
    });

    const tampered = await request(
      `/api/auth/sign-out/return?request=${encodeURIComponent(`${sealed.slice(0, -2)}AA`)}`,
    );
    expect(tampered.status).toBe(400);
  });

  test("never carries a return address the app did not register to the door", async () => {
    const client = await register();
    const asked = await endSession(
      client.client_id,
      "https://elsewhere.example/",
    );
    expect(asked.status).toBe(302);
    const door = new URL(asked.headers.get("location")!);
    expect(door.pathname).toBe("/sign-out");
    expect(door.searchParams.has("request")).toBe(false);
  });
});

/** A browser navigation to the end-session endpoint, as Dex sends it. */
const endSession = (clientId: string, returnTo: string, cookie = "") =>
  request(
    `/api/auth/oauth2/end-session?${new URLSearchParams({
      client_id: clientId,
      post_logout_redirect_uri: returnTo,
      state: "s1",
    })}`,
    { headers: { accept: "text/html", cookie }, redirect: "manual" },
  );
