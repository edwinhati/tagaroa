import { expect, test } from "bun:test";

import type { Suppression } from "../../domain/entities/suppression.entity";
import type {
  MessageRepository,
  ReceiptOutcome,
} from "../../domain/repositories/message.repository";
import type { SuppressionRepository } from "../../domain/repositories/suppression.repository";
import type { ProviderName } from "../../domain/value-objects/carrier.vo";
import type { Receipt } from "../../domain/value-objects/delivery-receipt.vo";
import { RecordReceiptsUseCase } from "./record-receipts.use-case";

const bounce = {
  destination: "gone@example.com",
  providerId: "re_1",
  status: "bounced",
  suppress: "bounced",
} as const;

const raisedAfter = async (
  outcome: ReceiptOutcome,
  options: {
    provider?: ProviderName;
    receipt?: Receipt;
    sentTo?: string | null;
  } = {},
) => {
  const raised: Suppression[] = [];
  await new RecordReceiptsUseCase(
    {
      applyReceipt: async () => ({
        destination:
          options.sentTo === undefined
            ? outcome === "unmatched"
              ? null
              : bounce.destination
            : options.sentTo,
        outcome,
      }),
    } as unknown as MessageRepository,
    {
      add: async (suppression: Suppression) => {
        raised.push(suppression);
      },
    } as unknown as SuppressionRepository,
  ).execute(options.provider ?? "resend", [options.receipt ?? bounce]);
  return raised;
};

const suppressionsAfter = async (outcome: ReceiptOutcome) =>
  (await raisedAfter(outcome)).length;

test("a bounce blocks the address the first time it arrives", async () => {
  expect(await suppressionsAfter("applied")).toBe(1);
});

test("a bounce for a message not yet recorded as sent still blocks it", async () => {
  expect(await suppressionsAfter("unmatched")).toBe(1);
});

test("a retried bounce leaves an address an admin has cleared alone", async () => {
  expect(await suppressionsAfter("repeat")).toBe(0);
});

test("a WhatsApp opt-out blocks the number exactly as it was sent", async () => {
  // Meta reports the WhatsApp ID, which can differ from the number sent
  // (no `+`, or Mexico's 521/52): the key must be the message's own.
  const [raised] = await raisedAfter("applied", {
    provider: "meta",
    receipt: {
      destination: "5215555550100",
      providerId: "wamid.1",
      status: "failed",
      suppress: "opted_out",
    } as unknown as Receipt,
    sentTo: "+525555550100",
  });
  expect(raised?.destination).toBe("+525555550100");
});

test("a delivery closes the message and blocks nobody", async () => {
  const raised = await raisedAfter("applied", {
    receipt: { ...bounce, status: "delivered", suppress: null },
  });
  expect(raised).toEqual([]);
});

test("an unmatched bounce that names no address blocks nothing", async () => {
  const raised = await raisedAfter("unmatched", {
    receipt: { ...bounce, destination: null },
  });
  expect(raised).toEqual([]);
});

test("a suppression is raised on the channel the provider carries", async () => {
  const [raised] = await raisedAfter("unmatched", {
    provider: "twilio",
    receipt: {
      destination: "+15555550100",
      providerId: "SM1",
      status: "bounced",
      suppress: "opted-out",
    },
  });
  expect(raised?.channel).toBe("sms");
  expect(raised?.destination).toBe("+15555550100");
  expect(raised?.reason).toBe("opted-out");
});
