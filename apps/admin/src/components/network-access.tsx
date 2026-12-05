import { type Wire } from "@repo/contracts";
import { type NetworkAccessStatus } from "@repo/contracts/netbird";
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxValue,
  useComboboxAnchor,
} from "@repo/ui/components/combobox";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { announce } from "../lib/api";
import { type Directory } from "../lib/directory";
import {
  assignNetworkGroups,
  groupsOf,
  networkAssignmentsQueryOptions,
  networkGroupsQueryOptions,
  networkStatusQueryOptions,
  personNetworkAccessQueryOptions,
  refreshNetworkAccess,
} from "../lib/network-access";
import { Mark, SurfaceBanner } from "./admin-surface";
import { exactTime } from "./notification-status";
import { MutedLine, Row, Unread } from "./person-workspace/tab-row";

/** A pass runs every minute; one this old means the sync has stalled. */
const STALE_MS = 5 * 60_000;

/** Whether core has NetBird settings: `undefined` until the status is read. */
export const useNetworkConfigured = () => {
  const status = useQuery(networkStatusQueryOptions);
  return status.data && status.data.configured;
};

/** NetBird's mark (thesvg.org), in its own colours, beside each heading about it. */
export function NetBirdLogo() {
  return (
    <svg
      aria-hidden="true"
      className="size-3.5 shrink-0"
      viewBox="0 70 512 372"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g transform="translate(-.385 1.9)">
        <path
          d="M364.3 68c-61.8 5.7-92.5 41.3-104.1 59.3l-5.2 9.1c-.4.8-.6 1.3-.6 1.3l-.1-.1L79.5 440.2h218L512.4 68z"
          fill="#f68330"
        />
        <path d="M297.5 440.2.4 125s336-90.2 368.7 191.4z" fill="#f68330" />
        <path
          d="m253.5 138.9-91.2 157.9 135.2 143.4 71.6-124c-11.3-96.9-58.5-149.7-115.6-177.3"
          fill="#f35e32"
        />
      </g>
    </svg>
  );
}

/** NetBird's groups once the sync is on, and a name for any group id. */
const useNetworkGroups = () => {
  const configured = useNetworkConfigured() === true;
  const groups = useQuery({
    ...networkGroupsQueryOptions,
    enabled: configured,
  });
  const known = (id: string) =>
    groups.data?.some((group) => group.id === id) === true;
  const name = (id: string) =>
    groups.data?.find((group) => group.id === id)?.name ??
    (groups.data ? `${id} (deleted in NetBird)` : id);
  return { configured, groups, known, name };
};

/** How the sync is doing: when it last succeeded, and why it is failing if it is. */
export function NetworkSyncStatus() {
  const status = useQuery(networkStatusQueryOptions);
  if (!status.data?.configured) return null;
  // Measured against when core answered, which refetches every minute.
  return networkStatusLine(status.data, status.dataUpdatedAt);
}

/** When the sync last succeeded, and why it is failing if it is. */
export function networkStatusLine(
  {
    failedAt,
    failure,
    succeededAt,
  }: Pick<Wire<NetworkAccessStatus>, "failedAt" | "failure" | "succeededAt">,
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
            NetBird is not in step.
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
            NetBird may be out of step.
          </span>{" "}
          {last} A pass should run every minute, so suspensions may not be
          reaching NetBird.
        </p>
      </SurfaceBanner>
    );
  return (
    <p className="text-[12px] text-muted-foreground">
      NetBird last synced at {exactTime(succeededAt)}.
    </p>
  );
}

/** Groups as labels, for anyone who may not change them or while NetBird is out. */
function GroupLabels({
  ids,
  name,
}: {
  ids: string[];
  name: (id: string) => string;
}) {
  return ids.length ? (
    <span className="gap-1.5 flex flex-wrap">
      {ids.map((id) => (
        <Mark key={id} label={name(id)} tone="done" />
      ))}
    </span>
  ) : (
    <span className="text-[12px] text-muted-foreground">No NetBird groups</span>
  );
}

/**
 * The NetBird groups a subsidiary (`teamId` null) or unit gives its members, and below
 * a unit, everyone in the units under it. Each change saves at once; only a
 * super-admin may make one. A chip is removed by unticking it in the list.
 */
export function NetworkGroupsPicker({
  canManage,
  name,
  organizationId,
  teamId,
}: {
  canManage: boolean;
  name: string;
  organizationId: string;
  teamId: string | null;
}) {
  const queryClient = useQueryClient();
  const anchor = useComboboxAnchor();
  const configured = useNetworkConfigured();
  const network = useNetworkGroups();
  const assignments = useQuery({
    ...networkAssignmentsQueryOptions,
    enabled: network.configured,
  });
  const save = useMutation({
    // A group deleted in NetBird would be refused, so a save drops it.
    mutationFn: (groupIds: string[]) =>
      assignNetworkGroups({
        groupIds: groupIds.filter(network.known),
        organizationId,
        teamId,
      }),
    onError: announce.failed,
    onSettled: () => refreshNetworkAccess(queryClient),
    onSuccess: () => announce.done(`Network access for ${name} updated`),
  });

  if (configured === undefined) return null;
  if (!configured) return <Mark label="NetBird sync off" tone="quiet" />;
  if (!assignments.data)
    return assignments.error ? (
      <Mark label="NetBird unavailable" tone="warn" />
    ) : null;

  const current = groupsOf(assignments.data, organizationId, teamId);
  const shown = save.isPending ? save.variables : current;

  if (!canManage) return <GroupLabels ids={shown} name={network.name} />;
  if (!network.groups.data)
    return network.groups.error ? (
      <span className="gap-2 flex flex-wrap items-center">
        <GroupLabels ids={shown} name={network.name} />
        <Mark label="NetBird unavailable" tone="warn" />
      </span>
    ) : null;

  return (
    <Combobox
      disabled={save.isPending}
      itemToStringLabel={network.name}
      items={network.groups.data.map((group) => group.id)}
      multiple
      onValueChange={(ids: string[]) => save.mutate(ids)}
      value={shown}
    >
      <ComboboxChips className="sm:w-80 w-full" ref={anchor}>
        <ComboboxValue>
          {(ids: string[]) => (
            <>
              {ids.map((id) => (
                <ComboboxChip key={id} showRemove={false}>
                  {network.name(id)}
                </ComboboxChip>
              ))}
              <ComboboxChipsInput
                aria-label={`NetBird groups for ${name}`}
                placeholder={ids.length ? "" : "Add NetBird groups"}
              />
            </>
          )}
        </ComboboxValue>
      </ComboboxChips>
      <ComboboxContent anchor={anchor}>
        <ComboboxEmpty>No NetBird group by that name.</ComboboxEmpty>
        <ComboboxList>
          {(id: string) => (
            <ComboboxItem key={id} value={id}>
              {network.name(id)}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

/** On a person's Access tab: which NetBird groups reach them, and why. */
export function PersonNetworkAccess({
  directory,
  personId,
}: {
  directory?: Directory;
  personId: string;
}) {
  const configured = useNetworkConfigured();
  const status = useQuery(networkStatusQueryOptions);
  const network = useNetworkGroups();
  const access = useQuery({
    ...personNetworkAccessQueryOptions(personId),
    enabled: configured === true,
  });
  const subsidiary = (id: string) =>
    directory?.subsidiaries.find((one) => one.id === id)?.name ?? id;
  const unit = (id: string) =>
    directory?.teams.find((one) => one.id === id)?.name ?? id;

  return (
    <Row
      title={
        <span className="gap-1.5 inline-flex items-center">
          <NetBirdLogo />
          Network access
        </span>
      }
      trailing={
        access.data?.blockedByTagaroa ? (
          <Mark label="Blocked in NetBird" tone="bad" />
        ) : null
      }
    >
      {configured === undefined ? (
        <Unread error={status.error} />
      ) : !configured ? (
        <MutedLine>NetBird sync is off.</MutedLine>
      ) : !access.data ? (
        <Unread error={access.error} />
      ) : (
        <>
          {access.data.netbirdUserIds.length ? null : (
            <MutedLine>
              Not linked to a NetBird user yet. They are linked by verified
              email within a minute of first signing in to NetBird.
            </MutedLine>
          )}
          {access.data.grants.length === 0 ? (
            <MutedLine>
              No NetBird groups from their subsidiaries or units.
            </MutedLine>
          ) : (
            <ul className="mt-1.5 gap-1 grid text-[13px]">
              {access.data.grants.map((grant) => (
                <li
                  key={`${grant.groupId}:${grant.teamId ?? grant.organizationId}`}
                >
                  <span className="font-medium">
                    {network.name(grant.groupId)}
                  </span>
                  <span className="text-muted-foreground">
                    {" from "}
                    {grant.teamId
                      ? `${unit(grant.teamId)} (${subsidiary(grant.organizationId)})`
                      : `everyone in ${subsidiary(grant.organizationId)}`}
                    {grant.throughTeamId
                      ? `, through their unit ${unit(grant.throughTeamId)}`
                      : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Row>
  );
}
