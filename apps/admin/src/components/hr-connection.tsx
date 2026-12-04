import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@repo/ui/components/alert-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { announce } from "../lib/api";
import {
  hrCompaniesQueryOptions,
  hrLinksQueryOptions,
  hrStatusQueryOptions,
  linkCompany,
  refreshHr,
} from "../lib/hr";
import { Mark, SurfaceBanner } from "./admin-surface";
import { exactTime } from "./notification-status";

/** A pass runs hourly; one this old means the sync has stalled. */
const STALE_MS = 3 * 60 * 60_000;
const NONE = "none";

/** How the Frappe HR sync is doing: when it last succeeded, and why it is failing if it is. */
export function HrSyncStatus() {
  const status = useQuery(hrStatusQueryOptions);
  if (!status.data?.configured) return null;
  const { failedAt, failure, succeededAt } = status.data;
  const failing =
    failedAt !== null &&
    (succeededAt === null || new Date(failedAt) > new Date(succeededAt));
  const stale =
    succeededAt === null ||
    status.dataUpdatedAt - new Date(succeededAt).getTime() > STALE_MS;
  const last = succeededAt
    ? `The last full pass was at ${exactTime(succeededAt)}.`
    : "No pass has succeeded yet.";

  if (failing)
    return (
      <SurfaceBanner tone="bad">
        <p>
          <span className="font-medium text-foreground">
            Frappe HR is not in step.
          </span>{" "}
          The pass at {exactTime(failedAt)} failed: {failure} {last}
        </p>
      </SurfaceBanner>
    );
  if (stale)
    return (
      <SurfaceBanner tone="warn">
        <p>
          <span className="font-medium text-foreground">
            Frappe HR may be out of step.
          </span>{" "}
          {last} A pass should run every hour, so joiners and leavers may be
          waiting.
        </p>
      </SurfaceBanner>
    );
  return (
    <p className="text-[12px] text-muted-foreground">
      Frappe HR last synced at {exactTime(succeededAt)}.
    </p>
  );
}

/**
 * The Frappe Company a subsidiary is synced from: its departments become units here and
 * its people are placed in them. Accounts are issued and offboarded from every HR record
 * either way (ADR 0004). Only a super-admin changes it, after confirming; a pass starts at once.
 */
export function HrCompanyPicker({
  canManage,
  name,
  organizationId,
}: {
  canManage: boolean;
  name: string;
  organizationId: string;
}) {
  const queryClient = useQueryClient();
  const status = useQuery(hrStatusQueryOptions);
  const configured = status.data?.configured === true;
  const links = useQuery({ ...hrLinksQueryOptions, enabled: configured });
  const companies = useQuery({
    ...hrCompaniesQueryOptions,
    enabled: configured && canManage,
  });
  const [pending, setPending] = useState<string | null | undefined>(undefined);
  const save = useMutation({
    mutationFn: (company: string | null) =>
      linkCompany({ company, organizationId }),
    onError: announce.failed,
    onSettled: () => refreshHr(queryClient),
    onSuccess: (_, company) =>
      announce.done(
        company
          ? `${name} now syncs from Frappe HR`
          : `${name} no longer syncs from Frappe HR`,
      ),
  });

  if (!status.data)
    return status.error ? (
      <Mark label="Frappe HR unavailable" tone="warn" />
    ) : null;
  if (!configured) return <Mark label="Frappe HR sync off" tone="quiet" />;
  if (!links.data)
    return links.error ? (
      <Mark label="Frappe HR unavailable" tone="warn" />
    ) : null;

  const current =
    links.data.find((link) => link.organizationId === organizationId)
      ?.company ?? null;
  const shown = save.isPending ? (save.variables ?? null) : current;
  const label = (company: string | null) =>
    company === null
      ? "Not synced"
      : (companies.data?.find((one) => one.name === company)?.displayName ??
        company);
  // A company another subsidiary syncs from cannot be chosen here.
  const taken = new Set(
    links.data
      .filter((link) => link.organizationId !== organizationId)
      .map((link) => link.company),
  );

  if (!canManage || !companies.data)
    return (
      <span className="gap-2 flex flex-wrap items-center">
        <Mark label={label(shown)} tone={shown ? "done" : "quiet"} />
        {canManage && companies.error ? (
          <Mark label="Frappe HR unavailable" tone="warn" />
        ) : null}
      </span>
    );

  return (
    <>
      <Select
        disabled={save.isPending}
        items={[
          { label: "Not synced", value: NONE },
          ...companies.data.map((company) => ({
            label: company.displayName,
            value: company.name,
          })),
        ]}
        onValueChange={(value) => {
          const company = !value || value === NONE ? null : value;
          if (company !== current) setPending(company);
        }}
        value={shown ?? NONE}
      >
        <SelectTrigger
          aria-label={`Frappe HR company for ${name}`}
          className="sm:w-80 w-full"
          size="sm"
        >
          <SelectValue placeholder="Choose a company" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>Not synced</SelectItem>
          {companies.data.map((company) => (
            <SelectItem
              disabled={taken.has(company.name)}
              key={company.name}
              value={company.name}
            >
              {company.displayName}
              {taken.has(company.name) ? " (another subsidiary)" : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <AlertDialog
        onOpenChange={(open) => {
          if (!open) setPending(undefined);
        }}
        open={pending !== undefined}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pending
                ? `Sync ${name} from ${label(pending)}?`
                : `Stop syncing ${name}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pending
                ? `A pass starts now. Each of ${label(pending)}'s departments becomes a unit in ${name}, unless it is already matched to one, and its people are placed in their department's unit. Accounts are issued and offboarded from Frappe HR either way.`
                : `Frappe HR stops adding units to ${name} and placing people in them. Its units and people stay as they are, and accounts are still issued and offboarded from Frappe HR.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm">Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pending !== undefined) save.mutate(pending);
                setPending(undefined);
              }}
              size="sm"
            >
              {pending ? "Start syncing" : "Stop syncing"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
