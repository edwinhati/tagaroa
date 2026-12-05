import { type Wire } from "@repo/contracts";
import { type HrStatus } from "@repo/contracts/hr";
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
import { Button, buttonVariants } from "@repo/ui/components/button";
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
  hrPersonQueryOptions,
  hrStatusQueryOptions,
  linkCompany,
  refreshHr,
  startHrPass,
} from "../lib/hr";
import { Mark, SurfaceBanner } from "./admin-surface";
import { exactTime } from "./notification-status";
import { MutedLine, Row, Unread } from "./person-workspace/tab-row";

/** A pass runs hourly; one this old means the sync has stalled. */
const STALE_MS = 3 * 60 * 60_000;
const NONE = "none";

/**
 * A super-admin's "Sync now": a pass starts at once rather than within the hour. It
 * runs in the background, so the status above it shows the result a little later.
 */
function SyncNow() {
  const queryClient = useQueryClient();
  const start = useMutation({
    mutationFn: startHrPass,
    onError: announce.failed,
    onSuccess: () => {
      announce.done("A Frappe HR pass has started");
      // The pass takes a while; read the status again once it has likely finished.
      setTimeout(() => void refreshHr(queryClient), 30_000);
    },
  });
  return (
    <Button
      disabled={start.isPending}
      onClick={() => start.mutate()}
      size="sm"
      variant="outline"
    >
      Sync now
    </Button>
  );
}

/** How the Frappe HR sync is doing, with "Sync now" for a super-admin. */
export function HrSyncStatus({ canSync }: { canSync: boolean }) {
  const status = useQuery(hrStatusQueryOptions);
  if (!status.data?.configured) return null;
  const line = statusLine(status.data, status.dataUpdatedAt);
  return (
    <div className="gap-3 flex flex-wrap items-start justify-between">
      <div className="min-w-0 flex-1">{line}</div>
      {canSync ? <SyncNow /> : null}
    </div>
  );
}

/** When the sync last succeeded, and why it is failing if it is. */
export function statusLine(
  { failedAt, failure, succeededAt }: Wire<HrStatus>,
  readAt: number,
) {
  const failing =
    failedAt !== null &&
    (succeededAt === null || new Date(failedAt) > new Date(succeededAt));
  const stale =
    succeededAt === null || readAt - new Date(succeededAt).getTime() > STALE_MS;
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

/**
 * On a person's Access tab: the Frappe HR record their account is linked to, as Frappe
 * has it now, and a link to it there. Work fields only; the personal address is a
 * separate read, one person at a time (`personalEmailQueryOptions`).
 */
export function PersonHrRecord({ personId }: { personId: string }) {
  const status = useQuery(hrStatusQueryOptions);
  const configured = status.data?.configured;
  const person = useQuery({
    ...hrPersonQueryOptions(personId),
    enabled: configured === true,
  });
  const found = person.data?.record;
  const leaving = found?.relievingDate;

  return (
    <Row
      action={
        person.data ? (
          <a
            className={buttonVariants({ size: "sm", variant: "outline" })}
            href={person.data.url}
            rel="noreferrer"
            target="_blank"
          >
            Open in Frappe HR
          </a>
        ) : null
      }
      title="Frappe HR"
      trailing={
        found && found.status !== "Active" ? (
          <Mark label={`${found.status} in HR`} tone="warn" />
        ) : null
      }
    >
      {configured === undefined ? (
        <Unread error={status.error} />
      ) : !configured ? (
        <MutedLine>Frappe HR sync is off.</MutedLine>
      ) : person.data === undefined ? (
        <Unread error={person.error} />
      ) : person.data === null ? (
        <MutedLine>
          Not linked to a Frappe HR record. An account is linked when HR issues
          it or adopts it by its company email.
        </MutedLine>
      ) : (
        <div className="mt-1.5 gap-0.5 grid text-[13px]">
          <p>
            <span className="font-medium">{person.data.employee}</span>
            {found ? (
              <span className="text-muted-foreground">
                {` · ${found.status}`}
                {found.company ? ` · ${found.company}` : ""}
                {found.department ? ` · ${found.department}` : ""}
              </span>
            ) : null}
          </p>
          {leaving ? (
            <p className="text-[12px] text-muted-foreground">
              Leaving on {leaving}.{" "}
              {found?.status === "Left"
                ? "Their account is offboarded that day."
                : "Their account is offboarded from that day once HR marks them Left."}
            </p>
          ) : null}
          {person.data.missing === "unreadable" ? (
            <MutedLine>Frappe HR could not be read just now.</MutedLine>
          ) : person.data.missing === "deleted" ? (
            <MutedLine>Frappe HR no longer has this record.</MutedLine>
          ) : null}
        </div>
      )}
    </Row>
  );
}

/**
 * Whether Frappe HR sets this person's position in this subsidiary: they have an HR
 * record and the subsidiary syncs from their company. Their Designation and Reports To
 * then replace an administrator's edit on the next pass.
 */
export const useHrSetsPosition = (
  personId: string,
  organizationId: string | null,
) => {
  const configured = useQuery(hrStatusQueryOptions).data?.configured === true;
  const person = useQuery({
    ...hrPersonQueryOptions(personId),
    enabled: configured && organizationId !== null,
  });
  const links = useQuery({
    ...hrLinksQueryOptions,
    enabled: configured && organizationId !== null,
  });
  const company = person.data?.record?.company;
  return (
    organizationId !== null &&
    Boolean(company) &&
    links.data?.some(
      (link) =>
        link.organizationId === organizationId && link.company === company,
    ) === true
  );
};
