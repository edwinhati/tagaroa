import { asObject } from "@repo/contracts";

import type {
  ChannelResult,
  OutgoingMessage,
} from "../../domain/repositories/message-carrier.port";
import { deadline, failed } from "./http-failure";

export interface TwilioConfig {
  accountSid: string;
  authToken: string;
  /** An SMS-capable number, or a messaging service SID. */
  from: string;
  /** Where Twilio posts delivery status; absent means no receipts. */
  statusCallback?: string;
}

const MESSAGING_SERVICE_SID = /^MG[0-9a-f]{32}$/;

export const twilioSender =
  (config: TwilioConfig) =>
  async (message: OutgoingMessage): Promise<ChannelResult> => {
    const form = new URLSearchParams({
      Body: message.payload.body,
      // Twilio refuses a messaging service SID in `From`; it has its own field.
      [MESSAGING_SERVICE_SID.test(config.from)
        ? "MessagingServiceSid"
        : "From"]: config.from,
      To: message.destination,
    });
    if (config.statusCallback)
      form.set("StatusCallback", config.statusCallback);

    const response = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}/Messages.json`,
      {
        body: form,
        headers: {
          authorization: `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString("base64")}`,
          "content-type": "application/x-www-form-urlencoded",
        },
        method: "POST",
        signal: deadline(),
      },
    );
    if (!response.ok) await failed("Twilio", response);

    // Accepted, so an unreadable reply costs the id only: failing here would
    // retry, and send the message twice.
    const body = asObject(await response.json().catch(() => undefined));
    return { providerId: typeof body?.sid === "string" ? body.sid : null };
  };
