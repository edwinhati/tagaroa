import { expect, test } from "bun:test";

import {
  metaNotification,
  resendEvent,
  twilioStatusCallback,
} from "./notification.webhook.schemas";

const firstMessage = (result: { error?: { issues: { message: string }[] } }) =>
  result.error?.issues[0]?.message;

test("a Resend email event must name the email it is about", () => {
  const result = resendEvent.safeParse({
    data: { to: ["ada@example.com"] },
    type: "email.bounced",
  });
  expect(result.success).toBe(false);
  expect(firstMessage(result)).toBe("Send the email's id.");
});

test("a Resend event that is not about an email passes without an id", () => {
  expect(
    resendEvent.safeParse({ data: { id: "c_1" }, type: "contact.created" })
      .success,
  ).toBe(true);
});

test("a Resend event drops the keys the parsers do not read", () => {
  expect(
    resendEvent.parse({
      created_at: "2026-12-01T00:00:00Z",
      data: { email_id: "re_1", from: "x@example.com", to: ["a@example.com"] },
      type: "email.sent",
    }),
  ).toEqual({
    data: { email_id: "re_1", to: ["a@example.com"] },
    type: "email.sent",
  });
});

test("a Resend body that is not an object, or has no data, is refused", () => {
  expect(resendEvent.safeParse("email.sent").success).toBe(false);
  expect(firstMessage(resendEvent.safeParse({ type: "email.sent" }))).toBe(
    "Send the event data.",
  );
});

test("a Twilio callback needs a sid and a status, in either spelling", () => {
  expect(
    twilioStatusCallback.safeParse({ SmsSid: "SM1", SmsStatus: "delivered" })
      .success,
  ).toBe(true);
  expect(
    firstMessage(twilioStatusCallback.safeParse({ MessageStatus: "failed" })),
  ).toBe("Send the message's sid.");
  expect(
    firstMessage(twilioStatusCallback.safeParse({ MessageSid: "SM1" })),
  ).toBe("Send the message's status.");
});

test("a Meta notification without statuses passes, so inbound messages are not retried", () => {
  expect(
    metaNotification.safeParse({
      entry: [{ changes: [{ value: { messages: [{ id: "wamid.1" }] } }] }],
    }).success,
  ).toBe(true);
});

test("a Meta status must carry an id, and its error codes must be numbers", () => {
  const status = (fields: Record<string, unknown>) => ({
    entry: [{ changes: [{ value: { statuses: [fields] } }] }],
  });
  expect(
    metaNotification.safeParse(status({ id: "", status: "failed" })).success,
  ).toBe(false);
  expect(
    metaNotification.safeParse(
      status({ errors: [{ code: "131050" }], id: "wamid.1", status: "failed" }),
    ).success,
  ).toBe(false);
  expect(
    metaNotification.safeParse(
      status({ errors: [{ code: 131050 }], id: "wamid.1", status: "failed" }),
    ).success,
  ).toBe(true);
});
