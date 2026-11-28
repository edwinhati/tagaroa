import { expect, test } from "bun:test";

import { type EnqueueInput, Message } from "./message.entity";

const input: EnqueueInput = {
  channel: "email",
  destination: "ada@example.com",
  idempotencyKey: null,
  key: "account.issued",
  locale: "en",
  payload: {
    body: "Temporary password: {{password}}",
    subject: "Welcome",
    variables: [],
  },
  secrets: { password: "hunter2-temporary" },
  suppressedReason: null,
  templateId: "tpl_1",
};

test("a message to a live destination waits for the dispatcher, secret held", () => {
  const message = Message.enqueue(input);

  expect(message.status).toBe("pending");
  expect(message.error).toBeNull();
  expect(message.completedAt).toBeNull();
  expect(message.secrets).toEqual({ password: "hunter2-temporary" });
});

test("a message to a suppressed destination is finished at once and never holds the secret", () => {
  const message = Message.enqueue({ ...input, suppressedReason: "bounced" });

  // All three together, or the dispatcher would try to send it.
  expect(message.status).toBe("suppressed");
  expect(message.error).toBe("Suppressed: bounced");
  expect(message.completedAt).toBeInstanceOf(Date);
  expect(message.secrets).toBeNull();
});
