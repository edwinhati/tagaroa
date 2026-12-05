import { Inject, Injectable } from "@nestjs/common";

import { Suppression } from "../../domain/entities/suppression.entity";
import {
  MESSAGE_REPOSITORY,
  type MessageRepository,
} from "../../domain/repositories/message.repository";
import {
  SUPPRESSION_REPOSITORY,
  type SuppressionRepository,
} from "../../domain/repositories/suppression.repository";
import {
  channelOf,
  type ProviderName,
} from "../../domain/value-objects/carrier.vo";
import type { Receipt } from "../../domain/value-objects/delivery-receipt.vo";

/**
 * What a provider says became of the messages it carried.
 *
 * A receipt that ends the destination's usefulness raises a suppression as
 * well as closing the message, because that is the part no provider tells the
 * other two about: a hard bounce, complaint or opt-out, or a WhatsApp failure
 * that ends the number's usefulness (see CONTEXT.md, Receipt).
 *
 * The suppression is keyed on the destination the matched message was sent
 * to, so it is the exact string the next send is checked against, whatever
 * form the provider reports (Meta's WhatsApp ID has no `+`, and can differ
 * from the number sent). Only a receipt that matches no message falls back to
 * the destination the provider reported.
 */
@Injectable()
export class RecordReceiptsUseCase {
  constructor(
    @Inject(MESSAGE_REPOSITORY) private readonly messages: MessageRepository,
    @Inject(SUPPRESSION_REPOSITORY)
    private readonly suppressions: SuppressionRepository,
  ) {}

  async execute(
    provider: ProviderName,
    receipts: readonly Receipt[],
  ): Promise<void> {
    const channel = channelOf(provider);

    for (const receipt of receipts) {
      const { destination: sentTo, outcome } =
        await this.messages.applyReceipt(receipt);
      const destination = sentTo ?? receipt.destination;

      // A repeat changes nothing: a provider retrying an old bounce must not
      // block again an address an admin has since cleared.
      if (outcome === "repeat" || receipt.suppress === null || !destination)
        continue;

      await this.suppressions.add(
        Suppression.raise({
          channel,
          destination,
          reason: receipt.suppress,
        }),
      );
    }
  }
}
