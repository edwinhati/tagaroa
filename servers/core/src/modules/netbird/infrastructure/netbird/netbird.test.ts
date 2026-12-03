import { afterEach, expect, spyOn, test } from "bun:test";

import { netbirdDirectory, toUser } from "./netbird";

afterEach(() => {
  (globalThis.fetch as unknown as { mockRestore?: () => void }).mockRestore?.();
});

test("a user is read field by field, and service users are dropped", () => {
  expect(
    toUser({
      auto_groups: ["g1", 7],
      email: "ada@acme.example",
      id: "nb1",
      is_blocked: false,
      is_service_user: false,
      role: "user",
    }),
  ).toEqual({
    blocked: false,
    email: "ada@acme.example",
    groups: ["g1"],
    id: "nb1",
    role: "user",
  });
  expect(
    toUser({ id: "svc", is_service_user: true, role: "admin" }),
  ).toBeUndefined();
  expect(toUser({ email: "no-id@acme.example", role: "user" })).toBeUndefined();
});

test("a missing list fails rather than reading as nobody", async () => {
  spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ message: "x" }));
  const directory = netbirdDirectory({ token: "t", url: "https://nb.example" });
  await expect(directory.users()).rejects.toThrow("no list");
});

test("an update sends the user's role, groups and block with the token", async () => {
  const fetch = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({}));
  await netbirdDirectory({ token: "t", url: "https://nb.example" }).update({
    blocked: true,
    email: null,
    groups: ["g1"],
    id: "google|1",
    role: "user",
  });
  const [url, init] = fetch.mock.calls[0]!;
  expect(url).toBe("https://nb.example/api/users/google%7C1");
  expect(init?.method).toBe("PUT");
  expect((init!.headers as Record<string, string>).authorization).toBe(
    "Token t",
  );
  expect(JSON.parse(init?.body as string)).toEqual({
    auto_groups: ["g1"],
    is_blocked: true,
    role: "user",
  });
});

test("a refused call throws with the status, never the body", async () => {
  spyOn(globalThis, "fetch").mockResolvedValue(
    new Response("token expired: secret detail", { status: 401 }),
  );
  await expect(
    netbirdDirectory({ token: "t", url: "https://nb.example" }).groups(),
  ).rejects.toThrow("NetBird answered 401 for /api/groups");
});

test("NetBird down, or answering with a web page, is named as NetBird's failure", async () => {
  const directory = netbirdDirectory({ token: "t", url: "https://nb.example" });
  const fetch = spyOn(globalThis, "fetch");
  fetch.mockRejectedValue(new TypeError("Unable to connect"));
  await expect(directory.users()).rejects.toThrow(
    "NetBird could not be reached.",
  );
  fetch.mockResolvedValue(new Response("<html>Sign in</html>"));
  await expect(directory.users()).rejects.toThrow(
    "NetBird answered without JSON for /api/users",
  );
});

test("a call that takes too long keeps its timeout", async () => {
  spyOn(globalThis, "fetch").mockRejectedValue(
    new DOMException("The operation timed out.", "TimeoutError"),
  );
  await expect(
    netbirdDirectory({ token: "t", url: "https://nb.example" }).groups(),
  ).rejects.toMatchObject({ name: "TimeoutError" });
});
