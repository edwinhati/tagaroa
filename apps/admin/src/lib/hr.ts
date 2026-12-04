import { type Wire } from "@repo/contracts";
import {
  type HrCompany,
  type HrCompanyLink,
  type HrPersonRecord,
  type HrStatus,
} from "@repo/contracts/hr";
import { type LinkCompanyBody } from "@repo/contracts/requests/hr";
import { type QueryClient, queryOptions } from "@tanstack/react-query";

import { coreMutationDocument, coreReadDocument } from "./api";

/** The Frappe HR connection (ADR 0004, ADR 0005): which company each subsidiary syncs from. */
export const HR_QUERY_KEY = ["admin", "hr"] as const;

export const hrStatusQueryOptions = queryOptions({
  queryKey: [...HR_QUERY_KEY, "status"],
  // A pass runs hourly; reading every minute shows a new failure soon enough.
  refetchInterval: 60_000,
  queryFn: () =>
    coreReadDocument<Wire<HrStatus>>(
      "/api/hr/status",
      "Could not read the Frappe HR sync status.",
    ),
});

export const hrCompaniesQueryOptions = queryOptions({
  queryKey: [...HR_QUERY_KEY, "companies"],
  queryFn: () =>
    coreReadDocument<HrCompany[]>(
      "/api/hr/companies",
      "Could not read Frappe HR's companies.",
    ),
});

export const hrLinksQueryOptions = queryOptions({
  queryKey: [...HR_QUERY_KEY, "links"],
  queryFn: () =>
    coreReadDocument<HrCompanyLink[]>(
      "/api/hr/links",
      "Could not read which companies are synced.",
    ),
});

export const hrPersonQueryOptions = (userId: string) =>
  queryOptions({
    queryKey: [...HR_QUERY_KEY, "people", userId],
    queryFn: () =>
      coreReadDocument<HrPersonRecord | null>(
        `/api/hr/people/${encodeURIComponent(userId)}`,
        "Could not read this person's Frappe HR record.",
      ),
  });

export const linkCompany = (body: LinkCompanyBody) =>
  coreMutationDocument(
    "/api/hr/links",
    "PUT",
    body,
    "Could not change the subsidiary's HR company.",
  );

/** Start a pass now; it runs in the background and the status shows how it went. */
export const startHrPass = () =>
  coreMutationDocument(
    "/api/hr/sync",
    "POST",
    {},
    "Could not start a Frappe HR pass.",
  );

/** A link starts a pass at once, so the status, the units and the people all change. */
export const refreshHr = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: HR_QUERY_KEY }),
    queryClient.invalidateQueries({ queryKey: ["admin", "directory"] }),
  ]);
