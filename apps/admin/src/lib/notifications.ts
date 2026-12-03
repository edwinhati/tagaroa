import { PAGE_SIZE, type Wire } from "@repo/contracts";
import {
  MESSAGE_SORT_FIELDS,
  MESSAGE_STATUSES,
  NOTIFICATION_CHANNELS,
  type NotificationChannel,
  SUPPRESSION_REASONS,
  SUPPRESSION_SORT_FIELDS,
  type ChannelHealth,
  type MessageRow,
  type NotificationOverview,
  type SuppressionRow,
  type TemplateRow,
} from "@repo/contracts/notifications";
import {
  type EditTemplateBody,
  type TemplateDraftBody,
} from "@repo/contracts/requests/notifications";
import { queryOptions } from "@tanstack/react-query";

import {
  coreMutationDocument,
  coreReadCollection,
  coreReadCollectionPage,
  coreReadDocument,
} from "./api";
import {
  type CollectionSearch,
  collectionRequest,
  facetSearch,
  parseCollectionSearch,
} from "./collection-search";

/**
 * The wording the workspace sends, and what became of each message.
 *
 * Unlike the rest of this surface, none of it goes through better-auth: the
 * notification module is ours, so these are plain fetches against
 * `servers/core` behind the same admin role.
 */

export type Channel = NotificationChannel;

export type Template = Wire<TemplateRow>;

export type Message = Wire<MessageRow>;

/** The overview with its two lists read in full. */
export type Overview = Omit<NotificationOverview, "channels" | "series"> & {
  channels: ChannelHealth[];
  series: NotificationOverview["series"]["data"];
};

export type Suppression = Wire<SuppressionRow>;

export interface DeliverySearch extends CollectionSearch {
  channel?: string[];
  status?: string[];
}

export interface SuppressionSearch extends CollectionSearch {
  channel?: string[];
  reason?: string[];
}

export const DELIVERY_FACETS = {
  channel: NOTIFICATION_CHANNELS,
  status: MESSAGE_STATUSES,
};

export const SUPPRESSION_FACETS = {
  channel: NOTIFICATION_CHANNELS,
  reason: SUPPRESSION_REASONS,
};

export const validateDeliverySearch = (
  search: Record<string, unknown>,
): DeliverySearch => ({
  ...parseCollectionSearch(search, MESSAGE_SORT_FIELDS),
  ...facetSearch(search, DELIVERY_FACETS),
});

export const validateSuppressionSearch = (
  search: Record<string, unknown>,
): SuppressionSearch => ({
  ...parseCollectionSearch(search, SUPPRESSION_SORT_FIELDS),
  ...facetSearch(search, SUPPRESSION_FACETS),
});

/** Every notification read sits under this key, so a write refreshes them all. */
export const NOTIFICATIONS_QUERY_KEY = ["admin", "notifications"] as const;

export type TemplateDraft = TemplateDraftBody;

export const templatesQueryOptions = queryOptions({
  queryKey: [...NOTIFICATIONS_QUERY_KEY, "templates"],
  queryFn: () =>
    coreReadCollection<Template>(
      `/api/notifications/templates?limit=${PAGE_SIZE.max}`,
      "Could not read the message wording.",
    ).then((collection) => collection.data),
});

/**
 * Delivery health. Polled, because a console that needs reloading to show a
 * failure is a console someone stops trusting.
 */
export const overviewQueryOptions = queryOptions({
  queryKey: [...NOTIFICATIONS_QUERY_KEY, "overview"],
  queryFn: () =>
    coreReadDocument<NotificationOverview>(
      `/api/notifications/overview?channelsLimit=${PAGE_SIZE.max}&seriesLimit=${PAGE_SIZE.max}`,
      "Could not read delivery health.",
    ).then((document) => ({
      ...document,
      channels: document.channels.data,
      series: document.series.data,
    })),
  refetchInterval: 15_000,
});

/**
 * The overview's one sentence: whether anything went out, and whether every
 * channel can send. A row of zeros says neither. A message that failed did not
 * go out, so it is never counted as sent.
 */
export function overviewSummary({
  channels,
  series,
  totals,
}: Pick<Overview, "channels" | "series" | "totals">): string {
  const fortnight = series.reduce((sum, day) => sum + day.sent, 0);
  const unready = channels.filter((channel) => !channel.configured).length;
  const failed =
    totals.failed > 0 ? `, ${totals.failed.toLocaleString()} failed` : "";
  const traffic =
    totals.sent > 0
      ? `${totals.sent.toLocaleString()} sent in the last 24 hours, ${Math.round((totals.delivered / totals.sent) * 100)}% delivered${failed}.`
      : fortnight > 0
        ? `Nothing sent in the last 24 hours${failed}; ${fortnight.toLocaleString()} sent in the last 14 days.`
        : failed
          ? `Nothing sent in the last 24 hours${failed}.`
          : "Nothing has been sent in the last 14 days.";
  const readiness =
    unready === 0
      ? ""
      : unready === channels.length
        ? " No channel has provider credentials yet."
        : ` ${unready} of ${channels.length} channels can't send until they have provider credentials.`;
  return `${traffic}${readiness}`;
}

export const messagesQueryOptions = (search: DeliverySearch) => {
  const url = collectionRequest(
    "/api/notifications/messages",
    search,
    DELIVERY_FACETS,
  );
  return queryOptions({
    queryKey: [...NOTIFICATIONS_QUERY_KEY, "messages", url],
    queryFn: () =>
      coreReadCollectionPage<Message>(url, "Could not read the message log."),
    refetchInterval: 15_000,
  });
};

export const suppressionsQueryOptions = (search: SuppressionSearch) => {
  const url = collectionRequest(
    "/api/notifications/suppressions",
    search,
    SUPPRESSION_FACETS,
  );
  return queryOptions({
    queryKey: [...NOTIFICATIONS_QUERY_KEY, "suppressions", url],
    queryFn: () =>
      coreReadCollectionPage<Suppression>(
        url,
        "Could not read the suppression list.",
      ),
  });
};

/** Lifting one lets the workspace write to that destination again. */
export const liftSuppression = (id: string) =>
  coreMutationDocument<void>(
    `/api/notifications/suppressions/${id}`,
    "DELETE",
    undefined,
    "Could not lift that suppression.",
  );

export const createTemplate = (draft: TemplateDraft) =>
  coreMutationDocument<void>(
    "/api/notifications/templates",
    "POST",
    draft,
    "Could not save that wording.",
  );

export const editTemplate = (
  id: string,
  draft: TemplateDraft,
  updatedAt: string | Date,
) =>
  coreMutationDocument<void>(
    `/api/notifications/templates/${id}`,
    "PUT",
    {
      ...draft,
      expectedUpdatedAt: new Date(updatedAt).toISOString(),
    } satisfies Wire<EditTemplateBody>,
    "Could not save that draft.",
  );

/** Publishing retires whichever version was published before it. */
export const publishTemplate = (id: string) =>
  coreMutationDocument<void>(
    `/api/notifications/templates/${id}/publish`,
    "POST",
    undefined,
    "Could not publish that version.",
  );

export const deleteTemplate = (id: string) =>
  coreMutationDocument<void>(
    `/api/notifications/templates/${id}`,
    "DELETE",
    undefined,
    "Could not discard that draft.",
  );

// GSM 03.38: the default alphabet, and the extension table whose characters
// each take an escape plus the character, so count twice. 0x09 is the capital
// Ç the ETSI table shows; Unicode's mapping reads it as ç, which is left out so
// it counts as UCS-2 and can only over-count, never under-bill.
const GSM_BASIC = new Set(
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà",
);
const GSM_EXTENDED = new Set("\f^{}\\[~]|€");

export interface SmsParts {
  /** What the limit counts: GSM-7 septets, or UTF-16 code units for UCS-2. */
  length: number;
  /** What one SMS on its own holds in this encoding. */
  single: number;
  /** The parts it is billed as. */
  segments: number;
}

/**
 * The SMS parts a text is billed as. Text wholly in the GSM-7 alphabet holds
 * 160 characters alone and 153 per part once split (the header joining the
 * parts takes 7). Any other character — an emoji, most non-Latin script —
 * sends the whole text as UCS-2: 70 alone, 67 per part.
 */
export const smsParts = (text: string): SmsParts => {
  const chars = [...text];
  const gsm = chars.every((c) => GSM_BASIC.has(c) || GSM_EXTENDED.has(c));
  const sizes = chars.map((c) =>
    gsm ? (GSM_EXTENDED.has(c) ? 2 : 1) : c.length,
  );
  const length = sizes.reduce((sum, size) => sum + size, 0);
  const [single, perPart] = gsm ? [160, 153] : [70, 67];
  let segments = 1;
  if (length > single) {
    // A part never splits a character: not an escape from the extension
    // character after it, nor an emoji's surrogate pair. So a part can end
    // one short, and a plain `length / perPart` would under-count.
    let used = 0;
    for (const size of sizes) {
      if (used + size > perPart) {
        segments += 1;
        used = 0;
      }
      used += size;
    }
  }
  return { length, segments, single };
};

/** `{{name}}` — what the wording asks the sender to supply. */
export const placeholdersIn = (text: string): string[] => [
  ...new Set(
    [...text.matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g)].map(
      (match) => match[1]!,
    ),
  ),
];

/**
 * A day under the volume chart. Recharts counts `index` over the labels it kept,
 * so on a narrow screen it is not the day's place in the series.
 */
export const dayTick = (
  series: Overview["series"],
  day: string,
  index: number,
): string => {
  if (day === series.at(-1)?.day) return "Today";
  const previous = series[series.findIndex((one) => one.day === day) - 1]?.day;
  // `YYYY-MM-DD`, a UTC day: its month is named on the first label and the 1st.
  const named = index === 0 || previous?.slice(0, 7) !== day.slice(0, 7);
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
    day: "numeric",
    timeZone: "UTC",
    ...(named ? { month: "short" } : {}),
  });
};
