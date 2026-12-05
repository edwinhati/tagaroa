import { describe, expect, it, test, spyOn } from "bun:test";

import { QueryClient } from "@tanstack/react-query";

import {
  admit,
  admitAdmin,
  sessionQueryOptions,
  domainMembershipQueryOptions,
  fetchDomainMemberships,
  isDomainAdmin,
  signInUrl,
  signOutTarget,
} from "./session";
import {
  createSessionQueryOptions,
  isAdmin,
  isAdmitted,
  isImpersonating,
  operatorOf,
} from "./session-state";
import { AUTH_URL, WORKSPACE_URL } from "./urls";

describe("signInUrl", () => {
  it("carries the way back, encoded", () => {
    const url = signInUrl(
      "http://localhost:3000/finance?tab=ledger",
      "http://localhost:3001",
    );
    expect(url).toBe(
      "http://localhost:3001/?redirect=http%3A%2F%2Flocalhost%3A3000%2Ffinance%3Ftab%3Dledger",
    );
    expect(new URL(url).searchParams.get("redirect")).toBe(
      "http://localhost:3000/finance?tab=ledger",
    );
  });

  it("keeps a path on the door and replaces an existing redirect", () => {
    const url = signInUrl(
      "http://localhost:3000/",
      "http://localhost:3001/sign-in?redirect=http://elsewhere",
    );
    expect(new URL(url).pathname).toBe("/sign-in");
    expect(new URL(url).searchParams.get("redirect")).toBe(
      "http://localhost:3000/",
    );
  });
});

describe("signOutTarget", () => {
  const before = globalThis.window;
  const at = async (signOut: () => Promise<{ error?: unknown }>) => {
    globalThis.window = {
      location: { origin: "http://localhost:3000" },
    } as typeof window;
    try {
      return new URL(await signOutTarget(signOut));
    } finally {
      globalThis.window = before;
    }
  };

  it("goes to the sign-in form, carrying the way back", async () => {
    const target = await at(async () => ({}));
    expect(target.pathname).toBe("/");
    expect(target.searchParams.get("redirect")).toBe("http://localhost:3000");
  });

  // The session is still live, so the form would send them straight back.
  it("goes to the door's sign-out page when the sign-out failed", async () => {
    for (const signOut of [
      async () => ({ error: { status: 500 } }),
      async () => {
        throw new TypeError("Failed to fetch");
      },
    ]) {
      const target = await at(signOut);
      expect(target.toString()).toBe(`${AUTH_URL}/sign-out`);
    }
  });
});

describe("isAdmitted", () => {
  it("refuses no session, and a session still on a temporary password", () => {
    expect(isAdmitted(null)).toBe(false);
    expect(isAdmitted({})).toBe(false);
    expect(isAdmitted({ user: { mustChangePassword: true } })).toBe(false);
    expect(isAdmitted({ user: { email: "e@tagaroa.com" } })).toBe(true);
    expect(isAdmitted({ user: { role: "admin" } })).toBe(false);
    expect(
      isAdmitted({ user: { role: "admin", twoFactorEnabled: true } }),
    ).toBe(true);
  });

  it("holds a privileged role anywhere in a multi-role column to two-factor", () => {
    expect(isAdmitted({ user: { role: "user, super-admin" } })).toBe(false);
    expect(
      isAdmitted({
        user: { role: "user,super-admin", twoFactorEnabled: true },
      }),
    ).toBe(true);
  });

  it("refuses an admin past two-factor while they are still on a temporary password", () => {
    expect(
      isAdmitted({
        user: {
          mustChangePassword: true,
          role: "admin",
          twoFactorEnabled: true,
        },
      }),
    ).toBe(false);
  });
});

describe("isAdmin", () => {
  it("finds a privileged role anywhere in the column, and nothing in no session", () => {
    expect(isAdmin({ user: { role: "user, access-reviewer" } })).toBe(true);
    expect(isAdmin({ user: { role: "helpdesk" } })).toBe(true);
    expect(isAdmin({ user: { role: "user" } })).toBe(false);
    expect(isAdmin({ user: { role: "administrator" } })).toBe(false);
    expect(isAdmin({ user: {} })).toBe(false);
    expect(isAdmin(null)).toBe(false);
  });
});

describe("operatorOf", () => {
  it("names the email, then the name, then nothing", () => {
    expect(operatorOf({ user: { email: "e@tagaroa.com", name: "E" } })).toBe(
      "e@tagaroa.com",
    );
    expect(operatorOf({ user: { name: "E" } })).toBe("E");
    expect(operatorOf({ user: {} })).toBe("");
    expect(operatorOf(null)).toBe("");
  });
});

describe("the session query", () => {
  const read = (
    getSession: () => Promise<{ data: unknown; error?: unknown }>,
  ) => new QueryClient().fetchQuery(createSessionQueryOptions(getSession));

  it("answers no session only when the core service says so", async () => {
    expect(await read(async () => ({ data: null, error: null }))).toBe(null);
  });

  it("fails when the read got no answer, rather than reading signed out", async () => {
    // A page being left has its reads cancelled; that is not a sign-out.
    await expect(
      read(() => Promise.reject(new TypeError("NetworkError"))),
    ).rejects.toThrow("NetworkError");
    await expect(
      read(async () => ({ data: null, error: { status: 503 } })),
    ).rejects.toThrow("The session could not be read.");
  });
});

describe("isImpersonating", () => {
  it("recognizes only a session issued by an operator", () => {
    expect(isImpersonating(null)).toBe(false);
    expect(isImpersonating({ session: {}, user: {} })).toBe(false);
    expect(
      isImpersonating({
        session: { impersonatedBy: "operator-id" },
        user: { id: "person-id" },
      }),
    ).toBe(true);
  });
});

describe("isDomainAdmin", () => {
  const ana = { user: { email: "ana@tagaroa.com", role: "user" } };
  const team = (domainSlug: string, administered = true) => ({
    administered,
    domainSlug,
    organizationId: "subsidiary",
    teamId: `team-${domainSlug}`,
  });

  it("passes only for a domain the server says this person administers", () => {
    expect(isDomainAdmin(ana, "engineering", [team("engineering")])).toBe(true);
    expect(isDomainAdmin(ana, "finance", [team("engineering")])).toBe(false);
    expect(
      isDomainAdmin(ana, "engineering", [team("engineering", false)]),
    ).toBe(false);
  });

  it("does not turn an identity role into business access", () => {
    const admin = { user: { role: "admin", twoFactorEnabled: true } };
    expect(isDomainAdmin(admin, "engineering", [])).toBe(false);
  });

  it("refuses no session, or one on a temporary password, whatever it is given", () => {
    expect(isDomainAdmin(null, "engineering", [team("engineering")])).toBe(
      false,
    );
    expect(
      isDomainAdmin(
        { user: { mustChangePassword: true, role: "user" } },
        "engineering",
        [team("engineering")],
      ),
    ).toBe(false);
  });
});

test("domain membership reads fail closed and reject malformed responses", async () => {
  for (const response of [
    new Response("unavailable", { status: 503 }),
    Response.json({ data: [{ domainSlug: "engineering" }] }),
    Response.json({ data: "engineering" }),
  ]) {
    expect(await fetchDomainMemberships(async () => response)).toEqual([]);
  }
  await expect(
    fetchDomainMemberships(() => Promise.reject(new TypeError("NetworkError"))),
  ).rejects.toThrow("NetworkError");
  const membership = {
    teamId: "immutable-team-id",
    organizationId: "subsidiary",
    domainSlug: "engineering",
    administered: false,
  };
  expect(
    await fetchDomainMemberships(async () =>
      Response.json({ data: [membership] }),
    ),
  ).toEqual([membership]);
});

describe("route admission", () => {
  const person = { user: { email: "ana@tagaroa.com", role: "user" } };
  const membership = (domainSlug: string) => ({
    teamId: `team-${domainSlug}`,
    organizationId: "subsidiary",
    domainSlug,
    administered: false,
  });
  const client = (
    session: import("./session-state").SessionState,
    slugs: string[] = [],
  ) => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(sessionQueryOptions.queryKey, session);
    queryClient.setQueryData(
      domainMembershipQueryOptions.queryKey,
      slugs.map(membership),
    );
    return queryClient;
  };

  it("admits only server-bound domains, deduplicating and ignoring display names", async () => {
    const result = await admit(
      client(person, ["engineering", "engineering", "Finance", "unknown"]),
      "engineering",
    );
    expect(result).toEqual({
      session: person,
      domains: [{ slug: "engineering", label: "Engineering", live: true }],
      admin: false,
    });
  });

  it("allows the workspace with no memberships and preserves coming-soon domains", async () => {
    expect((await admit(client(person))).domains).toEqual([]);
    expect(
      (await admit(client(person, ["finance"]), "finance")).domains,
    ).toEqual([{ slug: "finance", label: "Finance", live: false }]);
  });

  it("refuses domain access even for an identity super-admin without membership", async () => {
    await expect(
      admit(
        client({ user: { role: "super-admin", twoFactorEnabled: true } }),
        "engineering",
      ),
    ).rejects.toMatchObject({ options: { href: WORKSPACE_URL } });
    await expect(
      admit(client(person, ["engineering"]), "finance"),
    ).rejects.toMatchObject({ options: { href: WORKSPACE_URL } });
  });

  it("sends missing, temporary-password and non-MFA privileged sessions to sign-in", async () => {
    const previousWindow = Object.getOwnPropertyDescriptor(
      globalThis,
      "window",
    );
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: { href: "http://localhost:3000/engineering?tab=work" },
      },
    });
    try {
      for (const session of [
        null,
        { user: { mustChangePassword: true } },
        { user: { role: "admin" } },
      ]) {
        for (const guard of [
          () => admit(client(session, ["engineering"]), "engineering"),
          () => admitAdmin(client(session)),
        ]) {
          await expect(guard()).rejects.toMatchObject({
            options: { href: signInUrl(window.location.href) },
          });
        }
      }
    } finally {
      if (previousWindow)
        Object.defineProperty(globalThis, "window", previousWindow);
      else Reflect.deleteProperty(globalThis, "window");
    }
  });

  it("admits each MFA identity role to admin but sends ordinary members to the workspace", async () => {
    await expect(admitAdmin(client(person))).rejects.toMatchObject({
      options: { href: WORKSPACE_URL },
    });
    for (const role of [
      "access-reviewer",
      "helpdesk",
      "admin",
      "super-admin",
      "user, helpdesk",
    ]) {
      const session = { user: { role, twoFactorEnabled: true } };
      expect(await admitAdmin(client(session))).toEqual(session);
      expect((await admit(client(session))).admin).toBe(true);
    }
  });

  it("does not admit when the session or membership query fails", async () => {
    const queryClient = client(person, ["engineering"]);
    const query = spyOn(queryClient, "ensureQueryData").mockRejectedValue(
      new Error("query unavailable"),
    );
    try {
      await expect(admit(queryClient, "engineering")).rejects.toThrow(
        "query unavailable",
      );
    } finally {
      query.mockRestore();
    }
  });
});
