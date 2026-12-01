import { afterEach, expect, spyOn, test } from "bun:test";

import type { OutgoingMessage } from "../../domain/repositories/message-carrier.port";
import { outcomeFor } from "../../domain/value-objects/retry-policy.vo";
import { resendSender } from "./resend.channel";
import { twilioSender } from "./twilio.channel";
import { whatsAppSender } from "./whatsapp.channel";

const message: OutgoingMessage = {
  channel: "email",
  destination: "ada@example.com",
  id: "msg_1",
  locale: "en",
  payload: { body: "Hello", subject: "Hi", variables: [] },
};

const senders = {
  Resend: resendSender({ apiKey: "re_key", from: "Tagaroa <no-reply@x.dev>" }),
  Twilio: twilioSender({ accountSid: "AC1", authToken: "t", from: "+1555" }),
  WhatsApp: whatsAppSender({
    apiVersion: "v21.0",
    phoneNumberId: "1",
    token: "t",
  }),
};

afterEach(() => {
  (globalThis.fetch as unknown as { mockRestore?: () => void }).mockRestore?.();
});

/** A provider that accepts the connection and then never answers. */
const stall = () =>
  spyOn(globalThis, "fetch").mockImplementation(
    ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(init.signal?.reason),
        );
      })) as unknown as typeof fetch,
  );

for (const [provider, send] of Object.entries(senders)) {
  test(`${provider} gives up on a stalled call, and the failure is retried`, async () => {
    // The deadline, run out as soon as the call is in flight.
    const timeout = spyOn(AbortSignal, "timeout").mockImplementation(() => {
      const controller = new AbortController();
      setTimeout(() =>
        controller.abort(new DOMException("timed out", "TimeoutError")),
      );
      return controller.signal;
    });
    stall();

    const error = await send(message).catch((caught: unknown) => caught);
    timeout.mockRestore();

    expect(error).toBeInstanceOf(DOMException);
    expect(outcomeFor(error, 1, 5).status).toBe("pending");
  });
}

test("Resend sends the message id as its idempotency key", async () => {
  const fetched = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ id: "re_1" }),
  );

  await expect(senders.Resend(message)).resolves.toEqual({
    providerId: "re_1",
  });

  const init = fetched.mock.calls[0]?.[1] as RequestInit;
  expect(new Headers(init.headers).get("idempotency-key")).toBe("msg_1");
});

test("Twilio sends a messaging service SID as one, and a number as From", async () => {
  const fetched = spyOn(globalThis, "fetch").mockImplementation((async () =>
    Response.json({ sid: "SM1" })) as unknown as typeof fetch);
  const sms = { ...message, channel: "sms" as const, destination: "+15550101" };
  const service = `MG${"a".repeat(32)}`;

  await twilioSender({ accountSid: "AC1", authToken: "t", from: service })(sms);
  await senders.Twilio(sms);

  const form = (call: number) =>
    new URLSearchParams(
      String((fetched.mock.calls[call]![1] as RequestInit).body),
    );
  expect(form(0).get("MessagingServiceSid")).toBe(service);
  expect(form(0).has("From")).toBe(false);
  expect(form(1).get("From")).toBe("+1555");
  expect(form(1).has("MessagingServiceSid")).toBe(false);
});

test("WhatsApp sends the approved template with its values in order", async () => {
  const fetched = spyOn(globalThis, "fetch").mockImplementation((async () =>
    Response.json({
      messages: [{ id: "wamid.1" }],
    })) as unknown as typeof fetch);
  const whatsapp = {
    ...message,
    channel: "whatsapp" as const,
    destination: "+15550101",
    locale: "id",
    payload: { body: "account_issued", subject: null, variables: ["Ada", "x"] },
  };

  await expect(senders.WhatsApp(whatsapp)).resolves.toEqual({
    providerId: "wamid.1",
  });

  const [url, init] = fetched.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("https://graph.facebook.com/v21.0/1/messages");
  expect(init.method).toBe("POST");
  const headers = new Headers(init.headers);
  expect(headers.get("authorization")).toBe("Bearer t");
  expect(headers.get("content-type")).toBe("application/json");
  expect(JSON.parse(String(init.body))).toEqual({
    messaging_product: "whatsapp",
    template: {
      components: [
        {
          parameters: [
            { text: "Ada", type: "text" },
            { text: "x", type: "text" },
          ],
          type: "body",
        },
      ],
      language: { code: "id" },
      name: "account_issued",
    },
    to: "+15550101",
    type: "template",
  });
});

test("WhatsApp sends no body component for a template without values, and tolerates a reply without an id", async () => {
  const fetched = spyOn(globalThis, "fetch").mockImplementation((async () =>
    Response.json({})) as unknown as typeof fetch);
  const whatsapp = {
    ...message,
    channel: "whatsapp" as const,
    payload: { body: "hello_world", subject: null, variables: [] },
  };

  await expect(senders.WhatsApp(whatsapp)).resolves.toEqual({
    providerId: null,
  });
  const init = fetched.mock.calls[0]![1] as RequestInit;
  expect(JSON.parse(String(init.body)).template.components).toEqual([]);
});
