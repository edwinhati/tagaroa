import { expect, test } from "bun:test";

import type { Message } from "../../domain/entities/message.entity";
import { Template } from "../../domain/entities/template.entity";
import type { EnqueuedMessage } from "../../domain/repositories/message.repository";
import type {
  NotificationRepositories,
  NotificationUnitOfWork,
} from "../../domain/repositories/notification.unit-of-work";
import { SendNotificationUseCase } from "./send-notification.use-case";

const template = (locale: string, body = `Hello {{name}} (${locale})`) =>
  Template.restore({
    body,
    channel: "email",
    id: `template-${locale}`,
    key: "account.issued",
    locale,
    secrets: [],
    status: "published",
    subject: "Welcome",
    updatedAt: new Date(),
    variables: ["name", "password"],
    version: 1,
  });

const send = ({
  conflict = false,
  existing,
  published = [template("en")],
  suppressed,
}: {
  /** The insert hit the idempotency key, so it returned no row. */
  conflict?: boolean;
  existing?: EnqueuedMessage;
  published?: Template[];
  suppressed?: string;
} = {}) => {
  const enqueued: Message[] = [];
  const asked: string[][] = [];
  const repositories = {
    messages: {
      enqueue: async (message: Message) => {
        enqueued.push(message);
        return conflict
          ? undefined
          : { id: message.id, status: message.status };
      },
      findByIdempotencyKey: async () => existing,
    },
    suppressions: { reasonFor: async () => suppressed },
    templates: {
      publishedFor: async (
        _key: string,
        _channel: string,
        locales: readonly string[],
      ) => {
        asked.push([...locales]);
        return published.filter((row) => locales.includes(row.locale));
      },
    },
  } as unknown as NotificationRepositories;
  const unitOfWork: NotificationUnitOfWork = {
    transaction: (work) => work(repositories),
  };
  const useCase = new SendNotificationUseCase(unitOfWork, {
    defaultLocale: "en",
  });
  return { asked, enqueued, useCase };
};

const input = {
  channel: "email" as const,
  key: "account.issued",
  to: "ada@example.com",
  variables: { name: "Ada", password: "hunter2-hunter2" },
};

test("the caller's locale wins when it has published wording", async () => {
  const { asked, enqueued, useCase } = send({
    published: [template("en"), template("id")],
  });
  await useCase.execute({ ...input, locale: "id" });
  expect(asked).toEqual([["id", "en"]]);
  expect(enqueued[0]?.locale).toBe("id");
  expect(enqueued[0]?.payload.body).toBe("Hello Ada (id)");
});

test("a locale with no wording falls back to the default locale's", async () => {
  const { enqueued, useCase } = send();
  await useCase.execute({ ...input, locale: "fr" });
  expect(enqueued[0]?.locale).toBe("en");
});

test("no published wording in either locale throws and enqueues nothing", async () => {
  const { enqueued, useCase } = send({ published: [] });
  await expect(useCase.execute({ ...input, locale: "fr" })).rejects.toThrow(
    'No published email template for "account.issued" in fr or en',
  );
  expect(enqueued).toHaveLength(0);
});

test("the code-owned password never reaches the stored payload", async () => {
  const { enqueued, useCase } = send({
    published: [template("en", "Hi {{name}}, password {{password}}")],
  });
  await useCase.execute(input);
  expect(enqueued[0]?.payload.body).toBe("Hi Ada, password {{password}}");
  expect(enqueued[0]?.secrets).toEqual({ password: "hunter2-hunter2" });
});

test("a suppressed destination is recorded as suppressed with no secret held", async () => {
  const { enqueued, useCase } = send({ suppressed: "bounced" });
  const result = await useCase.execute(input);
  expect(result.status).toBe("suppressed");
  expect(enqueued[0]?.secrets).toBeNull();
});

test("a repeated idempotency key returns the first message", async () => {
  const existing = { id: "first", status: "sent" as const };
  const { useCase } = send({ conflict: true, existing });
  expect(await useCase.execute({ ...input, idempotencyKey: "k" })).toEqual(
    existing,
  );
});

test("a conflict with no message behind the key is an error, not a silent drop", async () => {
  const { useCase } = send({ conflict: true });
  await expect(
    useCase.execute({ ...input, idempotencyKey: "k" }),
  ).rejects.toThrow("Could not enqueue account.issued for email");
});
