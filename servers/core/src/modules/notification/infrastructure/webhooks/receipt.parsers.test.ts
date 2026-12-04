import { expect, test } from "bun:test";

import {
  metaReceipts,
  resendReceipts,
  twilioReceipts,
} from "./receipt.parsers";

test("a Resend bounce suppresses the address", () => {
  expect(
    resendReceipts({
      data: { email_id: "re_1", to: ["ada@example.com"] },
      type: "email.bounced",
    }),
  ).toEqual([
    {
      destination: "ada@example.com",
      providerId: "re_1",
      status: "bounced",
      suppress: "bounced",
    },
  ]);
});

test("a Resend delivery suppresses nothing, and junk is ignored", () => {
  expect(
    resendReceipts({ data: { email_id: "re_1" }, type: "email.delivered" })[0]
      ?.suppress,
  ).toBeNull();
  expect(resendReceipts({ type: "email.delivered" })).toEqual([]);
  expect(resendReceipts("nonsense")).toEqual([]);
});

test("a Resend event named after an Object.prototype member reports nothing", () => {
  for (const type of ["toString", "constructor", "__proto__", "valueOf"]) {
    expect(resendReceipts({ data: { email_id: "re_1" }, type })).toEqual([]);
  }
});

test("a Twilio STOP is an opt-out, an ordinary failure is not", () => {
  expect(
    twilioReceipts({
      ErrorCode: "21610",
      MessageSid: "SM1",
      MessageStatus: "failed",
      To: "+15550100",
    })[0]?.suppress,
  ).toBe("opted-out");

  expect(
    twilioReceipts({ MessageSid: "SM2", MessageStatus: "undelivered" })[0],
  ).toEqual({
    destination: null,
    providerId: "SM2",
    status: "bounced",
    suppress: null,
  });
});

test("Twilio's in-flight statuses report nothing", () => {
  expect(
    twilioReceipts({ MessageSid: "SM1", MessageStatus: "queued" }),
  ).toEqual([]);
});

test("reads WhatsApp statuses out of Meta's nesting", () => {
  expect(
    metaReceipts({
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [
                  { id: "wamid.1", recipient_id: "628110", status: "read" },
                  {
                    errors: [{ code: 131050 }],
                    id: "wamid.2",
                    recipient_id: "628111",
                    status: "failed",
                  },
                ],
              },
            },
          ],
        },
      ],
    }),
  ).toEqual([
    {
      destination: "+628110",
      providerId: "wamid.1",
      status: "delivered",
      suppress: null,
    },
    {
      destination: "+628111",
      providerId: "wamid.2",
      status: "bounced",
      suppress: "opted-out",
    },
  ]);
});

test("a Resend complaint suppresses as a complaint; sent and delayed only report sent", () => {
  const receipt = (type: string) =>
    resendReceipts({
      data: { email_id: "re_1", to: ["ada@example.com"] },
      type,
    })[0];

  // Recorded as bounced, though the mail arrived: the address is not mailed again.
  expect(receipt("email.complained")).toMatchObject({
    status: "bounced",
    suppress: "complained",
  });
  for (const type of ["email.sent", "email.delivery_delayed"])
    expect(receipt(type)).toMatchObject({ status: "sent", suppress: null });
  // Resend took the mail and then never sent it, so it is not left as sent.
  for (const type of ["email.failed", "email.suppressed"])
    expect(receipt(type)).toEqual({
      destination: "ada@example.com",
      providerId: "re_1",
      status: "bounced",
      suppress: null,
    });
  // Events the queue does not act on, such as opens, report nothing.
  expect(receipt("email.opened")).toBeUndefined();
});

test("a Resend recipient that is not a list leaves the destination unknown", () => {
  expect(
    resendReceipts({
      data: { email_id: "re_1", to: "ada@example.com" },
      type: "email.bounced",
    })[0]?.destination,
  ).toBeNull();
});

test("Twilio's legacy SMS fields are read, and OptOutType=STOP on a failed callback is an opt-out", () => {
  expect(
    twilioReceipts({ OptOutType: "STOP", SmsSid: "SM1", SmsStatus: "failed" }),
  ).toEqual([
    {
      destination: null,
      providerId: "SM1",
      status: "bounced",
      suppress: "opted-out",
    },
  ]);
  expect(
    twilioReceipts({ MessageSid: "SM2", MessageStatus: "delivered", To: "+1" }),
  ).toEqual([
    {
      destination: "+1",
      providerId: "SM2",
      status: "delivered",
      suppress: null,
    },
  ]);
  // Without an id there is no message to match.
  expect(twilioReceipts({ MessageStatus: "failed", To: "+1" })).toEqual([]);
});

test("an undeliverable WhatsApp number (131026) suppresses; sent and id-less statuses report nothing", () => {
  const statuses = (...rows: unknown[]) =>
    metaReceipts({ entry: [{ changes: [{ value: { statuses: rows } }] }] });

  expect(
    statuses({
      errors: [{ code: 131026 }],
      id: "wamid.1",
      recipient_id: "628110",
      status: "failed",
    }),
  ).toEqual([
    {
      destination: "+628110",
      providerId: "wamid.1",
      status: "bounced",
      suppress: "failed",
    },
  ]);
  expect(
    statuses({ id: "wamid.2", recipient_id: "628110", status: "sent" }),
  ).toEqual([]);
  expect(statuses({ recipient_id: "628110", status: "delivered" })).toEqual([]);
  // Only a bare WhatsApp ID gains a `+`; anything else is kept as reported.
  expect(
    statuses({ id: "wamid.3", recipient_id: "+628110", status: "delivered" })[0]
      ?.destination,
  ).toBe("+628110");
  expect(metaReceipts({ entry: "nonsense" })).toEqual([]);
});

test("a WhatsApp failure that says nothing lasting about the number bounces without suppressing it", () => {
  const failed = (errors: unknown) =>
    metaReceipts({
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [
                  {
                    errors,
                    id: "wamid.9",
                    recipient_id: "628110",
                    status: "failed",
                  },
                ],
              },
            },
          ],
        },
      ],
    })[0]?.suppress;

  // Rate limit, the 24-hour window, Meta declining one message, a generic error, none.
  for (const code of [131048, 131056, 131047, 131049, 131000]) {
    expect(failed([{ code }])).toBeNull();
  }
  expect(failed(undefined)).toBeNull();
  expect(failed([{ code: 131021 }])).toBe("failed");
  expect(failed([{ code: 131048 }, { code: 131050 }])).toBe("opted-out");
  // Against another suppressing code too, whichever Meta lists first.
  expect(failed([{ code: 131026 }, { code: 131050 }])).toBe("opted-out");
});
