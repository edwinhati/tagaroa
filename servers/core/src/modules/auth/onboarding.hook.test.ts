import { expect, test } from "bun:test";

import type { Database } from "../../platform/database/database.module";
import type { SendInput } from "../notification/application/notification.facade";
import {
  issuedNotification,
  OnboardingHook,
  resetNotification,
} from "./onboarding.hook";

test("addresses an issued account by name, with its temporary password", () => {
  expect(
    issuedNotification(
      {
        data: { personalEmail: "ada@personal.example" },
        email: "ada@tagaroa.com",
        password: "hunter2-hunter2",
      },
      { user: { email: "ada@tagaroa.com", id: "u1", name: "Ada Lovelace" } },
    ),
  ).toEqual({
    // The personal address, because there is no workspace mailbox to read yet.
    to: "ada@personal.example",
    variables: {
      // The workspace address still travels in the message: it is the one they
      // sign in with.
      email: "ada@tagaroa.com",
      name: "Ada Lovelace",
      password: "hunter2-hunter2",
    },
  });
});

test("falls back to the address when the account has no name", () => {
  expect(
    issuedNotification(
      {
        data: { personalEmail: "ada@personal.example" },
        password: "hunter2-hunter2",
      },
      { user: { email: "ada@tagaroa.com", name: "  " } },
    )?.variables.name,
  ).toBe("ada@tagaroa.com");
});

test("sends nothing when the response carries no account", () => {
  expect(issuedNotification({ password: "hunter2" }, {})).toBeUndefined();
  expect(
    issuedNotification({}, { user: { email: "ada@tagaroa.com" } }),
  ).toBeUndefined();
});

test("sends nothing when no personal address was supplied", () => {
  expect(
    issuedNotification(
      { email: "ada@tagaroa.com", password: "hunter2-hunter2" },
      { user: { email: "ada@tagaroa.com", id: "u1", name: "Ada Lovelace" } },
    ),
  ).toBeUndefined();
});

test("a reissued password is addressed to the personal address on file", () => {
  expect(
    resetNotification(
      { newPassword: "second-password", userId: "u1" },
      {
        email: "ada@tagaroa.com",
        name: null,
        personalEmail: "ada@personal.example",
      },
    ),
  ).toEqual({
    to: "ada@personal.example",
    variables: {
      email: "ada@tagaroa.com",
      name: "ada@tagaroa.com",
      password: "second-password",
    },
  });
});

test("sends nothing for a user id that matches no account", () => {
  expect(
    resetNotification({ newPassword: "second-password" }, undefined),
  ).toBeUndefined();
});

test("sends nothing for an account recorded before personal addresses were", () => {
  expect(
    resetNotification(
      { newPassword: "second-password", userId: "u1" },
      { email: "ada@tagaroa.com", name: null, personalEmail: null },
    ),
  ).toBeUndefined();
});

type Account = {
  email: string;
  name: string | null;
  personalEmail: string | null;
};

/** The hook with its one account lookup and the sender stubbed. */
const hookWith = (
  accounts: Account[],
  send: (input: SendInput) => Promise<{ id: string; status: string }>,
  lookupError?: Error,
) => {
  const sent: SendInput[] = [];
  const logged: string[] = [];
  let reads = 0;
  const database = {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            reads += 1;
            if (lookupError) throw lookupError;
            return accounts;
          },
        }),
      }),
    }),
  } as unknown as Database;
  const hook = new OnboardingHook(database, {
    send: async (input) => {
      sent.push(input);
      return (await send(input)) as never;
    },
  });
  // Every argument, as Nest writes them: a stack starts with the error's message.
  (
    hook as unknown as { logger: { error: (...args: unknown[]) => void } }
  ).logger = {
    error: (...args) => logged.push(args.map(String).join(" ")),
  };
  return { hook, logged, reads: () => reads, sent };
};

const queued = async () => ({ id: "m1", status: "pending" });

const issueRequest = {
  data: { personalEmail: "ada@personal.example" },
  email: "ada@tagaroa.com",
  password: "hunter2-hunter2",
};

test("an issued account queues one welcome per account and says so on the response", async () => {
  const { hook, sent } = hookWith([], queued);
  const returned: Record<string, unknown> = {
    user: { email: "ada@tagaroa.com", id: "u1", name: "Ada" },
  };

  await hook.accountIssued({ body: issueRequest, context: { returned } });

  expect(sent).toEqual([
    {
      channel: "email",
      idempotencyKey: "account.issued:u1",
      key: "account.issued",
      to: "ada@personal.example",
      variables: {
        email: "ada@tagaroa.com",
        name: "Ada",
        password: "hunter2-hunter2",
      },
    },
  ]);
  expect(returned.onboarding).toEqual({
    destination: "ada@personal.example",
    queued: true,
  });
});

test("an issue without a personal address tells the admin nothing was queued", async () => {
  const { hook, sent } = hookWith([], queued);
  const returned: Record<string, unknown> = {
    user: { email: "ada@tagaroa.com", id: "u1" },
  };

  await hook.accountIssued({
    body: { email: "ada@tagaroa.com", password: "hunter2-hunter2" },
    context: { returned },
  });

  expect(sent).toEqual([]);
  expect(returned.onboarding).toEqual({
    destination: null,
    queued: false,
    reason: "No personal address was given",
  });
});

test("a suppressed address is reported as not queued", async () => {
  const { hook } = hookWith([], async () => ({
    id: "m1",
    status: "suppressed",
  }));
  const returned: Record<string, unknown> = {
    user: { email: "ada@tagaroa.com", id: "u1" },
  };

  await hook.accountIssued({ body: issueRequest, context: { returned } });

  expect(returned.onboarding).toEqual({
    destination: "ada@personal.example",
    queued: false,
    reason: "That address is suppressed",
  });
});

test("a queue failure is reported, never thrown, and never logs the password", async () => {
  const { hook, logged } = hookWith([], async () => {
    throw new Error('insert failed: {"password":"hunter2-hunter2"}');
  });
  const returned: Record<string, unknown> = {
    user: { email: "ada@tagaroa.com", id: "u1" },
  };

  await hook.accountIssued({ body: issueRequest, context: { returned } });

  expect(returned.onboarding).toEqual({
    destination: "ada@personal.example",
    queued: false,
    reason: "The notification could not be queued",
  });
  expect(logged).toHaveLength(1);
  expect(logged.join("")).not.toContain("hunter2-hunter2");
});

test("a reissued password goes to the personal address on file, every time", async () => {
  const { hook, sent } = hookWith(
    [
      {
        email: "ada@tagaroa.com",
        name: "Ada",
        personalEmail: "ada@home.example",
      },
    ],
    queued,
  );
  const body = { newPassword: "second-password", userId: "u1" };

  for (let round = 0; round < 2; round += 1) {
    const returned: Record<string, unknown> = { status: true };
    await hook.passwordReset({ body, context: { returned } });
    expect(returned.onboarding).toEqual({
      destination: "ada@home.example",
      queued: true,
    });
  }

  // No idempotency key: a second reissue is a second message they need.
  expect(sent).toHaveLength(2);
  for (const input of sent) {
    expect(input).toEqual({
      channel: "email",
      key: "account.password-reset",
      to: "ada@home.example",
      variables: {
        email: "ada@tagaroa.com",
        name: "Ada",
        password: "second-password",
      },
    });
  }
});

test("a refused password reset, or one naming no user, sends nothing and reads nothing", async () => {
  const account = {
    email: "ada@tagaroa.com",
    name: "Ada",
    personalEmail: "ada@home.example",
  };
  const body = { newPassword: "second-password", userId: "u1" };
  const { hook, reads, sent } = hookWith([account], queued);

  // After hooks run for refusals too: an APIError, a `false`, or nothing.
  for (const returned of [
    { status: false },
    { message: "Forbidden", status: "FORBIDDEN" },
    undefined,
  ]) {
    await hook.passwordReset({ body, context: { returned } });
  }
  await hook.passwordReset({
    body: { newPassword: "second-password" },
    context: { returned: { status: true } },
  });

  expect(sent).toEqual([]);
  expect(reads()).toBe(0);
});

test("a reset for an account with no personal address is reported, not sent", async () => {
  const { hook, sent } = hookWith(
    [{ email: "ada@tagaroa.com", name: null, personalEmail: null }],
    queued,
  );
  const returned: Record<string, unknown> = { status: true };

  await hook.passwordReset({
    body: { newPassword: "second-password", userId: "u1" },
    context: { returned },
  });

  expect(sent).toEqual([]);
  expect(returned.onboarding).toEqual({
    destination: null,
    queued: false,
    reason: "No personal address is on file",
  });
});

// The password is already set by now: a thrown error would answer the reset with a
// failure, and the admin would lose the only copy of the new password.
test("a failed account lookup is reported, never thrown, and never logs the password", async () => {
  const { hook, logged, sent } = hookWith(
    [],
    queued,
    new Error('query failed: {"password":"second-password"}'),
  );
  const returned: Record<string, unknown> = { status: true };

  await hook.passwordReset({
    body: { newPassword: "second-password", userId: "u1" },
    context: { returned },
  });

  expect(sent).toEqual([]);
  expect(returned).toEqual({
    onboarding: {
      destination: null,
      queued: false,
      reason: "The notification could not be queued",
    },
    status: true,
  });
  expect(logged).toHaveLength(1);
  expect(logged.join("")).not.toContain("second-password");
});
