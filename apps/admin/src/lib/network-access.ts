import { type Wire } from "@repo/contracts";
import {
  type NetworkAccessStatus,
  type NetworkGroup,
  type NetworkGroupAssignment,
  type PersonNetworkAccess,
} from "@repo/contracts/netbird";
import { type AssignGroupsBody } from "@repo/contracts/requests/netbird";
import { type QueryClient, queryOptions } from "@tanstack/react-query";

import { coreMutationDocument, coreReadDocument } from "./api";

/** Network access (ADR 0006): NetBird groups given by subsidiaries and units. */

export const networkStatusQueryOptions = queryOptions({
  queryKey: ["admin", "netbird", "status"],
  queryFn: () =>
    coreReadDocument<Wire<NetworkAccessStatus>>(
      "/api/netbird/status",
      "Could not read the NetBird sync status.",
    ),
});

export const networkGroupsQueryOptions = queryOptions({
  queryKey: ["admin", "netbird", "groups"],
  queryFn: () =>
    coreReadDocument<NetworkGroup[]>(
      "/api/netbird/groups",
      "Could not read NetBird's groups.",
    ),
});

export const networkAssignmentsQueryOptions = queryOptions({
  queryKey: ["admin", "netbird", "assignments"],
  queryFn: () =>
    coreReadDocument<NetworkGroupAssignment[]>(
      "/api/netbird/assignments",
      "Could not read network access.",
    ),
});

export const personNetworkAccessQueryOptions = (userId: string) =>
  queryOptions({
    queryKey: ["admin", "netbird", "people", userId],
    queryFn: () =>
      coreReadDocument<PersonNetworkAccess>(
        `/api/netbird/people/${encodeURIComponent(userId)}`,
        "Could not read this person's network access.",
      ),
  });

/** The groups one subsidiary (`teamId` null) or unit gives, as assigned now. */
export const groupsOf = (
  assignments: NetworkGroupAssignment[],
  organizationId: string,
  teamId: string | null,
) =>
  assignments
    .filter(
      (assignment) =>
        assignment.organizationId === organizationId &&
        assignment.teamId === teamId,
    )
    .map((assignment) => assignment.groupId);

export const assignNetworkGroups = (body: AssignGroupsBody) =>
  coreMutationDocument(
    "/api/netbird/assignments",
    "PUT",
    body satisfies AssignGroupsBody,
    "Could not change network access.",
  );

/** Assignments, people's access and the last pass all change after a save. */
export const refreshNetworkAccess = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: ["admin", "netbird"] });
