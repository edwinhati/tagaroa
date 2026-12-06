import { WORKING_DOMAINS } from "@repo/contracts";
import { type BindDomainBody } from "@repo/contracts/requests/access-control";
import {
  type AddMemberBody,
  type AddTeamMemberBody,
} from "@repo/contracts/requests/auth-management";
import { domains } from "@repo/shell/domains";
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
import { Avatar, AvatarFallback } from "@repo/ui/components/avatar";
import { Button } from "@repo/ui/components/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@repo/ui/components/combobox";
import { InputGroupAddon } from "@repo/ui/components/input-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { announce, coreMutationDocument } from "../lib/api";
import {
  bindTeamDomain,
  teamDomainBindingsQueryOptions,
} from "../lib/business-access";
import { type Directory } from "../lib/directory";
import { refreshNetworkAccess } from "../lib/network-access";
import { type Person, refreshPeople } from "../lib/people";
import { Mark, Nothing, PANEL } from "./admin-surface";
import { NetworkGroupsPicker, useNetworkConfigured } from "./network-access";

export function TeamList({
  canManage,
  canManageNetwork,
  directory,
  organizationId,
  people,
  subsidiaryMemberIds,
}: {
  canManage: boolean;
  canManageNetwork: boolean;
  directory?: Directory;
  organizationId: string;
  people: Person[];
  subsidiaryMemberIds: string[];
}) {
  const teams = (directory?.teams ?? []).filter(
    (team) => team.organizationId === organizationId,
  );

  if (teams.length === 0) {
    return (
      <Nothing title="No teams yet">
        {canManage
          ? "Create a team to assign domain access."
          : "An identity administrator must create one before domain access can be assigned."}
      </Nothing>
    );
  }

  return (
    <div className="gap-4 flex flex-col">
      {teams.map((team) => (
        <TeamRow
          canManage={canManage}
          canManageNetwork={canManageNetwork}
          key={team.id}
          memberIds={team.memberIds}
          name={team.name}
          organizationId={organizationId}
          people={people}
          subsidiaryMemberIds={subsidiaryMemberIds}
          teamId={team.id}
        />
      ))}
    </div>
  );
}

function TeamRow({
  canManage,
  canManageNetwork,
  memberIds,
  name,
  organizationId,
  people,
  subsidiaryMemberIds,
  teamId,
}: {
  canManage: boolean;
  canManageNetwork: boolean;
  memberIds: string[];
  name: string;
  organizationId: string;
  people: Person[];
  subsidiaryMemberIds: string[];
  teamId: string;
}) {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const bindings = useQuery(teamDomainBindingsQueryOptions);
  const networkConfigured = useNetworkConfigured();
  const domainSlug =
    bindings.data?.find((binding) => binding.teamId === teamId)?.domainSlug ??
    null;
  const link = useMutation({
    mutationFn: (slug: BindDomainBody["domainSlug"]) =>
      bindTeamDomain(teamId, slug),
    onError: announce.failed,
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: teamDomainBindingsQueryOptions.queryKey,
      });
      announce.done("Team domain updated");
    },
  });

  const roster = people.filter((person) => memberIds.includes(person.id));
  const outsiders = people.filter((person) => !memberIds.includes(person.id));

  // A roster change also changes who gets the unit's NetBird groups.
  const refresh = () =>
    Promise.all([
      refreshPeople(queryClient),
      refreshNetworkAccess(queryClient),
    ]);
  // Core writes the roster, so an admin need not belong to the subsidiary.
  const rosterPath = `/api/auth-management/subsidiaries/${organizationId}/teams/${teamId}/members`;

  const add = useMutation({
    mutationFn: (userId: string) =>
      subsidiaryMemberIds.includes(userId)
        ? coreMutationDocument(
            rosterPath,
            "POST",
            { userId } satisfies AddTeamMemberBody,
            `Could not add them to ${name}.`,
          )
        : coreMutationDocument(
            `/api/auth-management/subsidiaries/${organizationId}/members`,
            "POST",
            { role: "member", teamId, userId } satisfies AddMemberBody,
            `Could not add them to ${name}.`,
          ),
    onError: announce.failed,
    onSuccess: () => {
      announce.done(`Added to ${name}`);
      void refresh();
    },
  });

  const remove = useMutation({
    mutationFn: (userId: string) =>
      coreMutationDocument(
        `${rosterPath}/${encodeURIComponent(userId)}`,
        "DELETE",
        undefined,
        `Could not remove them from ${name}.`,
      ),
    onError: announce.failed,
    onSuccess: () => {
      announce.done(`Removed from ${name}`);
      void refresh();
    },
  });

  const domainLabel =
    domains.find((domain) => domain.slug === domainSlug)?.label ?? null;

  return (
    <section aria-label={name} className={PANEL}>
      <header className="gap-3 px-4 py-3 flex flex-wrap items-center justify-between border-b border-border">
        <div className="min-w-0">
          <h2 className="font-medium truncate text-[13px] text-foreground">
            {name}
          </h2>
          <p className="mt-0.5 text-[12px] text-muted-foreground tabular-nums">
            {roster.length === 1 ? "1 member" : `${roster.length} members`}
          </p>
        </div>
        {canManage ? (
          <label className="gap-2 flex items-center text-[12px] text-muted-foreground">
            Grants
            <Select
              items={[
                { label: "No domain", value: "none" },
                ...domains.map((domain) => ({
                  label: domain.label,
                  value: domain.slug,
                })),
              ]}
              value={domainSlug ?? "none"}
              onValueChange={(value) => {
                if (value)
                  link.mutate(
                    WORKING_DOMAINS.find((domain) => domain.slug === value)
                      ?.slug ?? null,
                  );
              }}
              disabled={
                bindings.isPending || bindings.isError || link.isPending
              }
            >
              <SelectTrigger
                aria-label={`Domain for ${name}`}
                className="w-40"
                size="sm"
              >
                <SelectValue placeholder="Choose domain" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No domain</SelectItem>
                {domains.map((domain) => (
                  <SelectItem key={domain.slug} value={domain.slug}>
                    {domain.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
        ) : (
          <Mark
            label={
              bindings.isError
                ? "Domain unavailable"
                : (domainLabel ?? "No domain")
            }
            tone={domainSlug ? "done" : "warn"}
          />
        )}
      </header>

      {networkConfigured === true ? (
        <div className="gap-3 px-4 py-2.5 flex flex-wrap items-center justify-between border-b border-border text-[12px] text-muted-foreground">
          <span>NetBird groups, also for every unit below</span>
          <NetworkGroupsPicker
            canManage={canManageNetwork}
            name={name}
            organizationId={organizationId}
            teamId={teamId}
          />
        </div>
      ) : null}

      {roster.length > 0 ? (
        <ul className="divide-y divide-border">
          {roster.map((person) => (
            <li className="gap-3 px-4 py-2.5 flex items-center" key={person.id}>
              <Avatar size="sm">
                <AvatarFallback>
                  {(person.name || person.email).trim().charAt(0).toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <PersonLabel person={person} />
              {canManage ? (
                <RemoveMember
                  email={person.email}
                  onRemove={() => remove.mutate(person.id)}
                  team={name}
                />
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">
          {domainLabel
            ? `Nobody here yet. Members will see ${domainLabel} in their workspace.`
            : "Nobody here yet."}
        </p>
      )}

      {canManage && outsiders.length > 0 ? (
        <footer className="px-4 py-2.5 border-t border-border">
          {/* Searchable: the list is everyone in the group not yet here. */}
          <Combobox
            disabled={add.isPending}
            itemToStringLabel={(person: Person) =>
              `${person.name} ${person.email}`
            }
            items={outsiders}
            // An action, not a value: nothing stays selected or in the input.
            inputValue={query}
            onInputValueChange={(value, { reason }) =>
              setQuery(reason === "item-press" ? "" : value)
            }
            onValueChange={(person: Person | null) => {
              if (person) add.mutate(person.id);
            }}
            value={null}
          >
            <ComboboxInput
              aria-label={`Add someone to ${name}`}
              className="w-64"
              disabled={add.isPending}
              placeholder="Add someone"
            >
              <InputGroupAddon>
                <PlusIcon aria-hidden="true" strokeWidth={1.5} />
              </InputGroupAddon>
            </ComboboxInput>
            <ComboboxContent>
              <ComboboxEmpty>Nobody by that name or email.</ComboboxEmpty>
              <ComboboxList>
                {(person: Person) => (
                  <ComboboxItem key={person.id} value={person}>
                    <PersonLabel person={person} />
                  </ComboboxItem>
                )}
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
        </footer>
      ) : null}
    </section>
  );
}

/** A person's name over their address, or the address alone when that is all there is. */
function PersonLabel({ person }: { person: Person }) {
  const named = person.name && person.name !== person.email;
  return (
    <span className="min-w-0 flex-1">
      <span className="font-medium block truncate text-[13px] text-foreground">
        {named ? person.name : person.email}
      </span>
      {named ? (
        <span className="font-mono block truncate text-[11px] text-muted-foreground">
          {person.email}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Team membership controls workspace admission. Business permissions are
 * managed under Business access so the two facts cannot be confused.
 */
function RemoveMember({
  email,
  onRemove,
  team,
}: {
  email: string;
  onRemove: () => void;
  team: string;
}) {
  const [confirming, setConfirming] = useState(false);

  return (
    <>
      <Button
        aria-label={`Remove ${email} from ${team}`}
        data-tone="muted"
        onClick={() => setConfirming(true)}
        size="icon-xs"
        variant="ghost"
      >
        <XIcon aria-hidden="true" strokeWidth={1.5} />
      </Button>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove from {team}?</AlertDialogTitle>
            <AlertDialogDescription>
              {email} will lose the domain access granted by this team.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm">Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                onRemove();
                setConfirming(false);
              }}
              size="sm"
              variant="destructive"
            >
              Remove from {team}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
