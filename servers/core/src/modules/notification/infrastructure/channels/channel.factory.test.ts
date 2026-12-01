import { afterEach, expect, mock, spyOn, test } from "bun:test";

import type { Logger } from "@nestjs/common";

import { ChannelError } from "../../domain/errors/channel.error";
import type { OutgoingMessage } from "../../domain/repositories/message-carrier.port";
import { outcomeFor } from "../../domain/value-objects/retry-policy.vo";
import { ChannelCarrier } from "./channel.factory";

const sms: OutgoingMessage = {
  channel: "sms",
  destination: "+15550100",
  id: "msg_1",
  locale: "en",
  payload: { body: "Your code is 1234", subject: null, variables: [] },
};

const email: OutgoingMessage = {
  ...sms,
  channel: "email",
  destination: "ada@example.com",
  payload: { body: "Hello", subject: "Hi", variables: [] },
};

const quietLogger = () => ({ log: mock() }) as unknown as Logger;

afterEach(() => {
  (globalThis.fetch as unknown as { mockRestore?: () => void }).mockRestore?.();
});

test("in production a channel without credentials fails for good, not on a retry", async () => {
  const carrier = new ChannelCarrier({ strict: true }, quietLogger());

  const error = await carrier.send(sms).catch((caught: unknown) => caught);

  expect(error).toBeInstanceOf(ChannelError);
  expect((error as ChannelError).permanent).toBe(true);
  // A first attempt out of five already ends the message.
  expect(outcomeFor(error, 1, 5).status).toBe("failed");
});

test("elsewhere a channel without credentials writes to the log and reaches no provider", async () => {
  // Refuses rather than passing through, so a regression cannot reach Twilio.
  const fetched = spyOn(globalThis, "fetch").mockRejectedValue(
    new Error("tests must not reach a provider"),
  );
  const logger = quietLogger();
  const carrier = new ChannelCarrier({ strict: false }, logger);

  await expect(carrier.send(sms)).resolves.toEqual({
    providerId: "console_msg_1",
  });
  expect(fetched).not.toHaveBeenCalled();
  expect(logger.log).toHaveBeenCalledTimes(1);
});

test("the log line leaves out the message text, which may carry a secret", async () => {
  const logger = quietLogger();
  const carrier = new ChannelCarrier({ strict: false }, logger);
  const secret = "Temporary password: hunter2";

  await carrier.send({ ...sms, payload: { ...sms.payload, body: secret } });
  await carrier.send({
    ...email,
    payload: { ...email.payload, body: secret, subject: secret },
  });

  const lines = (logger.log as ReturnType<typeof mock>).mock.calls.map(String);
  expect(lines).toHaveLength(2);
  for (const line of lines) {
    expect(line).not.toContain("hunter2");
    expect(line).toContain("msg_1");
  }
});

test("a channel holding credentials sends for real beside one that does not", async () => {
  const fetched = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ id: "re_1" }),
  );
  const carrier = new ChannelCarrier(
    {
      resend: { apiKey: "re_key", from: "Tagaroa <no-reply@x.dev>" },
      strict: false,
    },
    quietLogger(),
  );

  await expect(carrier.send(email)).resolves.toEqual({ providerId: "re_1" });
  await expect(carrier.send(sms)).resolves.toEqual({
    providerId: "console_msg_1",
  });
  expect(fetched).toHaveBeenCalledTimes(1);
  expect(String(fetched.mock.calls[0]?.[0])).toBe(
    "https://api.resend.com/emails",
  );
});
