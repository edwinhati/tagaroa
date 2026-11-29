import { expect, test } from "bun:test";

import {
  type EnqueueInput,
  Message,
} from "../../../domain/entities/message.entity";
import { Suppression } from "../../../domain/entities/suppression.entity";
import {
  messageMapper,
  queuedMessageMapper,
  suppressionMapper,
  templateMapper,
} from "./notification.mappers";

const input: EnqueueInput = {
  channel: "email",
  destination: "ada@example.com",
  idempotencyKey: "issue:ada",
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

test("an enqueued row leaves the dispatcher's bookkeeping to the column defaults", () => {
  const row = messageMapper.toPersistence(Message.enqueue(input));

  // Written here, a later save of the entity would be a read-modify-write
  // racing whichever drainer claimed the row in between.
  for (const column of [
    "attempts",
    "lockedAt",
    "nextAttemptAt",
    "providerId",
    "sentAt",
  ])
    expect(Object.keys(row)).not.toContain(column);

  expect(row).toMatchObject({
    channel: "email",
    completedAt: null,
    destination: "ada@example.com",
    error: null,
    idempotencyKey: "issue:ada",
    key: "account.issued",
    locale: "en",
    payload: input.payload,
    secrets: { password: "hunter2-temporary" },
    status: "pending",
    templateId: "tpl_1",
  });
});

test("a suppressed message is stored finished and without its secret", () => {
  const row = messageMapper.toPersistence(
    Message.enqueue({ ...input, suppressedReason: "bounced" }),
  );

  expect(row.status).toBe("suppressed");
  expect(row.error).toBe("Suppressed: bounced");
  expect(row.completedAt).toBeInstanceOf(Date);
  expect(row.secrets).toBeNull();
});

test("a claimed row becomes a queued message holding the claim's own time", () => {
  const claimedAt = new Date("2026-11-30T00:00:00.000Z");
  const message = queuedMessageMapper.toDomain({
    attempts: 2,
    channel: "sms",
    claimedAt,
    destination: "+15550100",
    id: "msg_1",
    locale: "en",
    payload: { body: "Code {{code}}", subject: null, variables: [] },
    secrets: { code: "123456" },
  });

  expect(message.id).toBe("msg_1");
  expect(message.attempts).toBe(2);
  expect(message.claimedAt).toBe(claimedAt);
  expect(message.outgoingPayload.body).toBe("Code 123456");
});

test("a template row restores with its wording", () => {
  const updatedAt = new Date("2026-11-30T00:00:00.000Z");
  const template = templateMapper.toDomain({
    body: "Hello {{name}}, your password is {{password}}",
    channel: "email",
    createdAt: updatedAt,
    id: "tpl_1",
    key: "account.issued",
    locale: "en",
    secrets: ["password"],
    status: "published",
    subject: "Welcome",
    updatedAt,
    updatedBy: "usr_1",
    variables: ["name", "password"],
    version: 3,
  });

  expect(template.version).toBe(3);
  expect(template.updatedAt).toBe(updatedAt);
  expect(template.status).toBe("published");
  expect(template.key).toBe("account.issued");
  expect(template.locale).toBe("en");
  expect(template.wording).toMatchObject({
    body: "Hello {{name}}, your password is {{password}}",
    channel: "email",
    secrets: ["password"],
    subject: "Welcome",
    variables: ["name", "password"],
  });
});

test("a suppression is stored as raised", () => {
  const suppression = Suppression.raise({
    channel: "whatsapp",
    destination: "+15550100",
    reason: "opted-out",
  });

  expect(suppressionMapper.toPersistence(suppression)).toEqual({
    channel: "whatsapp",
    destination: "+15550100",
    id: suppression.id,
    reason: "opted-out",
  });
});
