import { afterAll, expect, mock, test } from "bun:test";

type Answer = {
  data?: unknown;
  error?: { code?: string; message?: string } | null;
};

let session: () => Answer = () => ({});
let refusal: Answer["error"] = null;
const listed = [
  { id: "a", token: "this" },
  { id: "b", token: "other" },
];

// Better Auth's client is a proxy that cannot be stubbed in place. A module mock
// lasts for the whole Bun process, so the real one goes back after this file.
const real = { ...(await import("@repo/shell/auth-client")) };
afterAll(() => void mock.module("@repo/shell/auth-client", () => real));
void mock.module("@repo/shell/auth-client", () => ({
  authClient: {
    getSession: async () => session(),
    listSessions: async () => (refusal ? { error: refusal } : { data: listed }),
  },
}));
const { isStaleSignIn } = await import("@repo/shell/attempt-auth");
const { readSessions } = await import("./account-sessions");

test("names the current session", async () => {
  session = () => ({ data: { session: { token: "this" } } });
  const read = await readSessions();
  expect(read.currentToken).toBe("this");
  expect(read.sessions.map((row) => row.token)).toEqual(["this", "other"]);
});

test("a failed session read fails the list rather than hiding this device", async () => {
  session = () => ({ error: { message: "Too many requests" } });
  await expect(readSessions()).rejects.toThrow();
});

test("core's refusal of an old sign-in is told apart from a failed read", async () => {
  session = () => ({ data: { session: { token: "this" } } });
  for (const [code, stale] of [
    ["SESSION_NOT_FRESH", true],
    ["INTERNAL_SERVER_ERROR", false],
  ] as const) {
    refusal = { code, message: "Refused" };
    const error = await readSessions().catch((thrown) => thrown);
    expect(isStaleSignIn(error)).toBe(stale);
  }
  refusal = null;
});
