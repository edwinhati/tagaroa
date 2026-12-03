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

/** Whether core has NetBird settings; until it does, units show nothing about it. */
export const useNetworkConfigured = () =>
  useQuery(networkStatusQueryOptions).data?.configured === true;

/** A group's NetBird name, or its id when NetBird no longer has it. */
const useGroupName = () => {
  const status = useQuery(networkStatusQueryOptions);
  const groups = useQuery({
    ...networkGroupsQueryOptions,
    enabled: status.data?.configured === true,
  });
  return (id: string) =>
    groups.data?.find((group) => group.id === id)?.name ??
    (groups.data ? `${id} (deleted in NetBird)` : id);
};

/** Whether the sync is on and how its last pass went. Says nothing while all is well. */
export function NetworkSyncStatus() {
  const status = useQuery(networkStatusQueryOptions);
  if (!status.data) return null;
  const { configured, failedAt, failure, succeededAt } = status.data;
  if (!configured) return null;
  const failing =
    failedAt !== null &&
    (succeededAt === null || new Date(failedAt) > new Date(succeededAt));
  if (!failing) return null;
  return (
    <SurfaceBanner tone="bad">
      <p>
        <span className="font-medium text-foreground">
          NetBird is not in step.
        </span>{" "}
        The pass at {exactTime(failedAt)} failed: {failure}
        {succeededAt
          ? ` The last full pass was at ${exactTime(succeededAt)}.`
          : " No pass has succeeded yet."}
      </p>
    </SurfaceBanner>
  );
}

/**
 * The NetBird groups a subsidiary (`teamId` null) or unit gives its members, and below
 * a unit, everyone in the units under it. Each change saves at once; only a
 * super-admin may make one.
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
  const status = useQuery(networkStatusQueryOptions);
  const configured = status.data?.configured === true;
  const groups = useQuery({
    ...networkGroupsQueryOptions,
    enabled: configured,
  });
  const assignments = useQuery({
    ...networkAssignmentsQueryOptions,
    enabled: configured,
  });
  const groupName = useGroupName();
  const save = useMutation({
    mutationFn: (groupIds: string[]) =>
      assignNetworkGroups({ groupIds, organizationId, teamId }),
    onError: announce.failed,
    onSettled: () => refreshNetworkAccess(queryClient),
    onSuccess: () => announce.done(`Network access for ${name} updated`),
  });

  if (!status.data) return null;
  if (!configured) return <Mark label="NetBird sync off" tone="quiet" />;
  if (!assignments.data || (canManage && !groups.data))
    return assignments.error || groups.error ? (
      <Mark label="NetBird unavailable" tone="warn" />
    ) : null;

  const current = groupsOf(assignments.data, organizationId, teamId);
  const shown = save.isPending ? save.variables : current;

  if (!canManage)
    return shown.length ? (
      <span className="gap-1.5 flex flex-wrap">
        {shown.map((id) => (
          <Mark key={id} label={groupName(id)} tone="done" />
        ))}
      </span>
    ) : (
      <span className="text-[12px] text-muted-foreground">
        No NetBird groups
      </span>
    );

  return (
    <Combobox
      disabled={save.isPending}
      itemToStringLabel={groupName}
      items={(groups.data ?? []).map((group) => group.id)}
      multiple
      onValueChange={(ids: string[]) => save.mutate(ids)}
      value={shown}
    >
      <ComboboxChips className="sm:w-80 w-full" ref={anchor}>
        <ComboboxValue>
          {(ids: string[]) => (
            <>
              {ids.map((id) => (
                <ComboboxChip key={id}>{groupName(id)}</ComboboxChip>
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
              {groupName(id)}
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
  const status = useQuery(networkStatusQueryOptions);
  const configured = status.data?.configured === true;
  const access = useQuery({
    ...personNetworkAccessQueryOptions(personId),
    enabled: configured,
  });
  const groupName = useGroupName();
  const subsidiary = (id: string) =>
    directory?.subsidiaries.find((one) => one.id === id)?.name ?? id;
  const unit = (id: string) =>
    directory?.teams.find((one) => one.id === id)?.name ?? id;

  return (
    <Row
      title="Network access"
      trailing={
        access.data?.blockedByTagaroa ? (
          <Mark label="Blocked in NetBird" tone="bad" />
        ) : null
      }
    >
      {!status.data ? (
        <Unread error={status.error} />
      ) : !configured ? (
        <MutedLine>NetBird sync is off.</MutedLine>
      ) : !access.data ? (
        <Unread error={access.error} />
      ) : (
        <>
          {access.data.netbirdUserId ? null : (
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
                    {groupName(grant.groupId)}
                  </span>
                  <span className="text-muted-foreground">
                    {" "}
                    from{" "}
                    {grant.teamId
                      ? `${unit(grant.teamId)} (${subsidiary(grant.organizationId)})`
                      : subsidiary(grant.organizationId)}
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
