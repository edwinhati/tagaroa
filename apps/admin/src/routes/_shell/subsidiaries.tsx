import { mayRun } from "@repo/contracts/identity";
import { AppTrail, Page } from "@repo/shell/app-shell";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, getRouteApi } from "@tanstack/react-router";

import { Failed, Nothing, PANEL } from "../../components/admin-surface";
import { HrCompanyPicker, HrSyncStatus } from "../../components/hr-connection";
import {
  NetBirdLogo,
  NetworkGroupsPicker,
  NetworkSyncStatus,
} from "../../components/network-access";
import {
  CreateSubsidiary,
  CreateTeam,
} from "../../components/subsidiary-forms";
import { TeamList } from "../../components/subsidiary-teams";
import { directoryQueryOptions } from "../../lib/directory";
import { everyPersonQueryOptions } from "../../lib/people";

export const Route = createFileRoute("/_shell/subsidiaries")({
  validateSearch: (search: Record<string, unknown>): { id?: string } =>
    typeof search.id === "string" ? { id: search.id } : {},
  component: Subsidiaries,
});

const shellRoute = getRouteApi("/_shell");

function Subsidiaries() {
  const { id } = Route.useSearch();
  const { session } = shellRoute.useRouteContext();
  const directory = useQuery(directoryQueryOptions);
  const people = useQuery(everyPersonQueryOptions);

  const subsidiaries = directory.data?.subsidiaries ?? [];
  // One company at a time: the panel is the list, so the page is the detail.
  // An unscoped visit lands on the first, which the panel marks as current.
  const shown = subsidiaries.find((one) => one.id === id) ?? subsidiaries[0];
  const teams = (directory.data?.teams ?? []).filter(
    (team) => team.organizationId === shown?.id,
  );
  const canManage = mayRun(session?.user?.role, "administer");
  const canCreateSubsidiary = mayRun(session?.user?.role, "superAdmin");
  // Network access reaches the whole company VPN, so only a super-admin changes it.
  const canManageNetwork = mayRun(session?.user?.role, "superAdmin");
  // Linking a company makes units and moves people, so it is a super-admin's too.
  const canLinkCompany = mayRun(session?.user?.role, "superAdmin");

  return (
    <Page
      actions={
        <div className="gap-2 flex">
          {canCreateSubsidiary ? <CreateSubsidiary /> : null}
          {canManage && shown ? (
            // Keyed by subsidiary: react-query hands a waiting save the newest
            // props, so one made offline would reach the subsidiary opened next.
            <CreateTeam key={shown.id} organizationId={shown.id} />
          ) : null}
        </div>
      }
      breadcrumb={
        <AppTrail
          items={
            shown
              ? [
                  { label: "Subsidiaries", to: "/subsidiaries" },
                  { label: shown.name },
                ]
              : [{ label: "Subsidiaries" }]
          }
        />
      }
      description={
        shown
          ? "Team membership decides which domains appear in each workspace."
          : "Operating companies in the group."
      }
      footer={
        shown ? (
          <span className="tabular-nums">
            {teams.length === 1 ? "1 team" : `${teams.length} teams`}
          </span>
        ) : null
      }
      title={shown?.name ?? "Subsidiaries"}
    >
      {directory.isPending || people.isPending ? (
        <div className="gap-3 flex flex-col">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-24" />
        </div>
      ) : shown && people.data ? (
        <div className="gap-4 flex flex-col">
          <HrSyncStatus canSync={canLinkCompany} />
          <section
            aria-label={`Frappe HR for ${shown.name}`}
            className={`${PANEL} gap-3 px-4 py-3 flex flex-wrap items-center justify-between`}
          >
            <div className="min-w-0">
              <h2 className="font-medium text-[13px] text-foreground">
                Frappe HR
              </h2>
              <p className="mt-0.5 text-[12px] text-muted-foreground">
                The company whose departments become {shown.name}'s units.
              </p>
            </div>
            <HrCompanyPicker
              key={shown.id}
              canManage={canLinkCompany}
              name={shown.name}
              organizationId={shown.id}
            />
          </section>
          <NetworkSyncStatus />
          <section
            aria-label={`Network access for ${shown.name}`}
            className={`${PANEL} gap-3 px-4 py-3 flex flex-wrap items-center justify-between`}
          >
            <div className="min-w-0">
              <h2 className="gap-1.5 font-medium flex items-center text-[13px] text-foreground">
                <NetBirdLogo />
                Network access
              </h2>
              <p className="mt-0.5 text-[12px] text-muted-foreground">
                NetBird groups for everyone in {shown.name}.
              </p>
            </div>
            <NetworkGroupsPicker
              key={shown.id}
              canManage={canManageNetwork}
              name={shown.name}
              organizationId={shown.id}
              teamId={null}
            />
          </section>
          <TeamList
            canManageNetwork={canManageNetwork}
            canManage={canManage}
            directory={directory.data}
            organizationId={shown.id}
            people={people.data}
            subsidiaryMemberIds={shown.memberIds}
          />
        </div>
      ) : directory.isError || people.isError ? (
        // A roster nobody could read must not show as an empty team.
        <Failed
          error={
            directory.error ??
            people.error ?? { message: "Could not read the group." }
          }
          onRetry={() => {
            void directory.refetch();
            void people.refetch();
          }}
          what="group"
        />
      ) : (
        <Nothing title="No subsidiaries yet">
          {canCreateSubsidiary
            ? "Create the first subsidiary to start adding teams and assigning domain access."
            : "A super administrator must create the first subsidiary before teams and domain access can be managed."}
        </Nothing>
      )}
    </Page>
  );
}
