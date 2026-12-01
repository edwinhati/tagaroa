import { expect, test } from "bun:test";

import { type PositionRecord } from "@repo/contracts/directory";

import { Subsidiary, Team } from "../../domain/entities/subsidiary.entity";
import { type PositionRepository } from "../../domain/repositories/position.repository";
import { type SubsidiaryRepository } from "../../domain/repositories/subsidiary.repository";
import { GetGroupDirectoryUseCase } from "./get-group-directory.use-case";

const unused = async (): Promise<never> => {
  throw new Error("unused");
};

const positionsOf = (rows: PositionRecord[]): PositionRepository => ({
  list: async () => rows,
  listForUser: unused,
  remove: unused,
  save: unused,
});

test("returns every subsidiary and team as plain data, with members and positions", async () => {
  const position: PositionRecord = {
    id: "pos-1",
    managerUserId: null,
    organizationId: "org-1",
    title: "Lead",
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    updatedBy: null,
    userId: "person-1",
  };
  const subsidiaries: SubsidiaryRepository = {
    countSubsidiaries: unused,
    listSubsidiaries: async () => [
      Subsidiary.restore({ id: "org-1", name: "Shipping", slug: "shipping" }),
      // No member rows at all: an empty list, never undefined.
      Subsidiary.restore({ id: "org-2", name: "Empty", slug: "empty" }),
    ],
    listTeams: async () => [
      Team.restore({
        id: "team-1",
        memberIds: ["person-1"],
        name: "engineering",
        organizationId: "org-1",
      }),
    ],
    memberIdsBySubsidiary: async () =>
      new Map([["org-1", ["person-1", "person-2"]]]),
    membershipUserIds: unused,
  };

  const snapshot = await new GetGroupDirectoryUseCase(
    subsidiaries,
    positionsOf([position]),
  ).execute();

  expect(snapshot).toEqual({
    positions: [position],
    subsidiaries: [
      {
        id: "org-1",
        memberIds: ["person-1", "person-2"],
        name: "Shipping",
        slug: "shipping",
      },
      { id: "org-2", memberIds: [], name: "Empty", slug: "empty" },
    ],
    teams: [
      {
        id: "team-1",
        memberIds: ["person-1"],
        name: "engineering",
        organizationId: "org-1",
      },
    ],
  });
  expect(snapshot.teams[0]).not.toBeInstanceOf(Team);
});

test("an empty group is an empty snapshot", async () => {
  const subsidiaries: SubsidiaryRepository = {
    countSubsidiaries: unused,
    listSubsidiaries: async () => [],
    listTeams: async () => [],
    memberIdsBySubsidiary: async () => new Map(),
    membershipUserIds: unused,
  };

  expect(
    await new GetGroupDirectoryUseCase(subsidiaries, positionsOf([])).execute(),
  ).toEqual({ positions: [], subsidiaries: [], teams: [] });
});
