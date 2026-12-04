import { asObject } from "@repo/contracts";

import type { Receipt } from "../../domain/value-objects/delivery-receipt.vo";

/**
 * Three providers' payloads, translated into the one thing the domain knows.
 *
 * Infrastructure rather than domain: every shape here belongs to Resend, Twilio
 * or Meta and changes when they change it. What survives the translation — a
 * receipt, and whether it ends the destination's usefulness — is the part the
 * rest of the module reasons about.
 */
const asArray = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

const text = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

/** Resend's event names, and which of them end the address's usefulness. */
const RESEND_OUTCOMES: Record<string, Pick<Receipt, "status" | "suppress">> = {
  "email.bounced": { status: "bounced", suppress: "bounced" },
  "email.complained": { status: "bounced", suppress: "complained" },
  "email.delivered": { status: "delivered", suppress: null },
  "email.delivery_delayed": { status: "sent", suppress: null },
  // Accepted, then never sent: a bad recipient, a spent quota, or an address on
  // Resend's own suppression list. None of it is this workspace's to block.
  "email.failed": { status: "bounced", suppress: null },
  "email.suppressed": { status: "bounced", suppress: null },
  "email.sent": { status: "sent", suppress: null },
};

export const resendReceipts = (payload: unknown): Receipt[] => {
  const event = asObject(payload);
  const type = text(event?.type) ?? "";
  // Own keys only: `toString` must not find `Object.prototype`'s.
  const outcome = Object.hasOwn(RESEND_OUTCOMES, type)
    ? RESEND_OUTCOMES[type]
    : undefined;
  const data = asObject(event?.data);
  const providerId = text(data?.email_id);
  if (!outcome || !providerId) return [];

  const [to] = asArray(data?.to);
  return [{ ...outcome, destination: text(to), providerId }];
};

/** 21610 is Twilio's "this number sent STOP". */
const TWILIO_OPTED_OUT = "21610";

export const twilioReceipts = (
  params: Readonly<Record<string, string>>,
): Receipt[] => {
  const providerId = params.MessageSid ?? params.SmsSid;
  if (!providerId) return [];

  const status = params.MessageStatus ?? params.SmsStatus;
  const optedOut =
    params.ErrorCode === TWILIO_OPTED_OUT || params.OptOutType === "STOP";

  if (status === "delivered") {
    return [
      {
        destination: params.To ?? null,
        providerId,
        status: "delivered",
        suppress: null,
      },
    ];
  }
  if (status === "failed" || status === "undelivered") {
    return [
      {
        destination: params.To ?? null,
        providerId,
        status: "bounced",
        suppress: optedOut ? "opted-out" : null,
      },
    ];
  }
  return [];
};

/**
 * The Meta error codes that end a number's usefulness. Any other failure (rate
 * limits, the 24-hour window, Meta declining one message, a template fault)
 * says nothing lasting about the number, so it bounces that message only, as
 * Twilio's do.
 */
const META_SUPPRESSING = new Map<unknown, NonNullable<Receipt["suppress"]>>([
  [131050, "opted-out"], // the recipient stopped the business's marketing messages
  [131026, "failed"], // undeliverable: no WhatsApp on the number, or it cannot receive
  [131021, "failed"], // the recipient is the sending number itself
]);

export const metaReceipts = (payload: unknown): Receipt[] =>
  asArray(asObject(payload)?.entry).flatMap((entry) =>
    asArray(asObject(entry)?.changes).flatMap((change) =>
      asArray(asObject(asObject(change)?.value)?.statuses).flatMap(
        (raw): Receipt[] => {
          const update = asObject(raw);
          const providerId = text(update?.id);
          if (!providerId) return [];

          // Meta reports the WhatsApp ID, the number's digits without the `+`
          // a destination is written with (E.164); without it, an opt-out would
          // suppress a key no send ever looks up.
          const recipient = text(update?.recipient_id);
          const destination =
            recipient && /^\d+$/.test(recipient) ? `+${recipient}` : recipient;
          const status = text(update?.status);
          if (status === "delivered" || status === "read") {
            return [
              { destination, providerId, status: "delivered", suppress: null },
            ];
          }
          if (status !== "failed") return [];

          const codes = asArray(update?.errors).map(
            (error) => asObject(error)?.code,
          );
          // An opt-out outranks any other reason reported alongside it.
          const suppress = codes.includes(131050)
            ? "opted-out"
            : (codes.map((code) => META_SUPPRESSING.get(code)).find(Boolean) ??
              null);
          return [{ destination, providerId, status: "bounced", suppress }];
        },
      ),
    ),
  );
