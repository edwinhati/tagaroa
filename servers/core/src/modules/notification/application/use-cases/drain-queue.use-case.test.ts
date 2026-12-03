import { expect, test } from "bun:test";

import { QueuedMessage } from "../../domain/entities/queued-message.entity";
import { ChannelError } from "../../domain/errors/channel.error";
import type { OutgoingMessage } from "../../domain/repositories/message-carrier.port";
import type { MessageRepository } from "../../domain/repositories/message.repository";
import type { SuppressionRepository } from "../../domain/repositories/suppression.repository";
import type { DeliveryOutcome } from "../../domain/value-objects/retry-policy.vo";
import { DrainQueueUseCase } from "./drain-queue.use-case";

const queued = (id: string, attempts = 1, destination = `${id}@example.com`) =>
  QueuedMessage.restore({
    attempts,
    channel: "email",
    claimedAt: new Date(),
    destination,
    id,
    locale: "en",
    payload: {
      body: "Password: {{password}}",
      subject: "Welcome",
      variables: [],
    },
    secrets: { password: "hunter2-hunter2" },
  });

const drain = ({
  claimed,
  markSent = async () => {},
  markSuppressed = async () => {},
  send,
  suppressed = [],
}: {
  claimed: QueuedMessage[];
  markSent?: () => Promise<void>;
  markSuppressed?: () => Promise<void>;
  send: (message: OutgoingMessage) => Promise<{ providerId: string | null }>;
  suppressed?: string[];
}) => {
  const calls = {
    failed: [] as { id: string; outcome: DeliveryOutcome; reason: string }[],
    sent: [] as { id: string; providerId: string | null }[],
    suppressed: [] as string[],
    outgoing: [] as OutgoingMessage[],
  };
  const messages = {
    claimDue: async () => claimed,
    markSent: async (message: QueuedMessage, providerId: string | null) => {
      await markSent();
      calls.sent.push({ id: message.id, providerId });
    },
    markSuppressedBeforeSending: async (message: QueuedMessage) => {
      await markSuppressed();
      calls.suppressed.push(message.id);
    },
    recordFailure: async (
      message: QueuedMessage,
      outcome: DeliveryOutcome,
      reason: string,
    ) => {
      calls.failed.push({ id: message.id, outcome, reason });
    },
  } as unknown as MessageRepository;
  const suppressions = {
    keysAmong: async () => new Set(suppressed),
  } as unknown as SuppressionRepository;
  const useCase = new DrainQueueUseCase(
    messages,
    suppressions,
    {
      send: async (message) => {
        calls.outgoing.push(message);
        return send(message);
      },
    },
    { batchSize: 10, maxAttempts: 3, pollMilliseconds: 1_000, worker: true },
  );
  return { calls, run: () => useCase.execute() };
};

test("a sent message carries its secret to the carrier and is marked sent", async () => {
  const { calls, run } = drain({
    claimed: [queued("a")],
    send: async () => ({ providerId: "re_1" }),
  });

  await run();

  expect(calls.outgoing[0]?.payload.body).toBe("Password: hunter2-hunter2");
  expect(calls.sent).toEqual([{ id: "a", providerId: "re_1" }]);
  expect(calls.failed).toEqual([]);
});

test("a destination suppressed while queued is never handed to the carrier", async () => {
  const { calls, run } = drain({
    claimed: [queued("a"), queued("b")],
    send: async () => ({ providerId: "re_2" }),
    suppressed: ["email:a@example.com"],
  });

  await run();

  expect(calls.suppressed).toEqual(["a"]);
  expect(calls.outgoing.map((message) => message.id)).toEqual(["b"]);
});

test("a suppression on another channel does not stop this channel's message", async () => {
  // keysAmong matches on destination alone, so the same string refused on
  // WhatsApp comes back; only the channel in the key tells them apart.
  const { calls, run } = drain({
    claimed: [queued("a")],
    send: async () => ({ providerId: "re_3" }),
    suppressed: ["whatsapp:a@example.com", "sms:a@example.com"],
  });

  await run();

  expect(calls.suppressed).toEqual([]);
  expect(calls.sent).toEqual([{ id: "a", providerId: "re_3" }]);
});

test("a failure is recorded without the provider's words, which may echo the secret", async () => {
  const { calls, run } = drain({
    claimed: [queued("a")],
    send: async () => {
      throw new Error("rejected body Password: hunter2-hunter2");
    },
  });

  await run();

  expect(calls.failed).toHaveLength(1);
  expect(calls.failed[0]!.reason).not.toContain("hunter2");
  expect(calls.failed[0]!.outcome).toEqual({
    delaySeconds: 60,
    status: "pending",
  });
});

test("a permanent refusal, or the last attempt, fails the message for good", async () => {
  const { calls, run } = drain({
    claimed: [queued("permanent"), queued("last", 3)],
    send: async (message) => {
      throw message.id === "permanent"
        ? new ChannelError("invalid number", true)
        : new Error("timeout");
    },
  });

  await run();

  expect(
    Object.fromEntries(calls.failed.map(({ id, outcome }) => [id, outcome])),
  ).toEqual({
    last: { delaySeconds: null, status: "failed" },
    permanent: { delaySeconds: null, status: "failed" },
  });
});

test("an empty queue asks nothing of the carrier", async () => {
  const { calls, run } = drain({
    claimed: [],
    send: async () => ({ providerId: null }),
  });

  await run();

  expect(calls.outgoing).toEqual([]);
});

test("a message that lost its credential is never handed to the carrier", async () => {
  const spent = QueuedMessage.restore({
    attempts: 1,
    channel: "email",
    claimedAt: new Date(),
    destination: "spent@example.com",
    id: "spent",
    locale: "en",
    payload: {
      body: "Password: {{password}}",
      subject: "Welcome",
      variables: [],
    },
    secrets: null,
  });
  const { calls, run } = drain({
    claimed: [spent],
    send: async () => ({ providerId: "re_3" }),
  });

  await run();

  expect(calls.outgoing).toEqual([]);
  expect(calls.sent).toEqual([]);
  expect(calls.failed.map(({ id }) => id)).toEqual(["spent"]);
});

test("one message failing leaves the rest of the batch to be sent", async () => {
  const { calls, run } = drain({
    claimed: [queued("a"), queued("b"), queued("c")],
    send: async (message) => {
      if (message.id === "b") throw new Error("timeout");
      return { providerId: `re_${message.id}` };
    },
  });

  await run();

  expect(calls.sent.map(({ id }) => id).sort()).toEqual(["a", "c"]);
  expect(calls.failed.map(({ id }) => id)).toEqual(["b"]);
});

test("a suppression holds back the same address however its case is written", async () => {
  // The repository answers folded keys; the queued row keeps the spelling it
  // was sent to, so only a case-blind comparison stops it.
  const { calls, run } = drain({
    claimed: [queued("a", 1, "Ana@Example.COM")],
    send: async () => ({ providerId: "re_4" }),
    suppressed: ["email:ana@example.com"],
  });

  await run();

  expect(calls.suppressed).toEqual(["a"]);
  expect(calls.outgoing).toEqual([]);
});

test("a pass that cannot record one message still waits for the others", async () => {
  // Shutdown waits for the pass: one that ended here would cut "b" off between
  // the carrier taking it and the row saying so, and it would go out twice.
  const { calls, run } = drain({
    claimed: [queued("a"), queued("b")],
    markSuppressed: async () => {
      throw new Error("connection lost");
    },
    send: async () => {
      await Bun.sleep(20);
      return { providerId: "re_4" };
    },
    suppressed: ["email:a@example.com"],
  });

  await expect(run()).rejects.toThrow("connection lost");

  expect(calls.sent).toEqual([{ id: "b", providerId: "re_4" }]);
});

test("a message the provider took is never recorded as one it could not deliver", async () => {
  // On its last attempt, so a recorded failure would also be final.
  const { calls, run } = drain({
    claimed: [queued("a", 3), queued("b")],
    markSent: async () => {
      throw new Error("connection lost");
    },
    send: async () => ({ providerId: "re_5" }),
  });

  await expect(run()).rejects.toThrow("connection lost");

  expect(calls.outgoing.map(({ id }) => id)).toEqual(["a", "b"]);
  expect(calls.failed).toEqual([]);
});
