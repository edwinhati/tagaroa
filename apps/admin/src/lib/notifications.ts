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

/** A GSM-7 SMS on its own holds 160 characters. */
export const SMS_SEGMENT = 160;

/**
 * GSM-7 segments a text is billed as. A long text is split into parts that
 * each give 7 characters to the header joining them up again, so they hold
 * 153 each, not 160.
 */
export const smsSegments = (length: number): number =>
  length <= SMS_SEGMENT ? 1 : Math.ceil(length / 153);

/** `{{name}}` — what the wording asks the sender to supply. */
export const placeholdersIn = (text: string): string[] => [
  ...new Set(
    [...text.matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g)].map(
      (match) => match[1]!,
    ),
  ),
];
