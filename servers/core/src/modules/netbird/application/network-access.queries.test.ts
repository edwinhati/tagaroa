import { expect, test } from "bun:test";

import type { NetworkDirectory } from "../domain/network-directory.port";
import type { NetworkAccessRepository } from "../domain/repositories/network-access.repository";
import { NetworkAccessQueries } from "./network-access.queries";

const queries = new NetworkAccessQueries(
  { configured: true } as NetworkDirectory,
  {
    assignments: async () => [
      { groupId: "g-all", organizationId: "acme", teamId: null },
      { groupId: "g-eng", organizationId: "acme", teamId: "eng" },
      { groupId: "g-platform", organizationId: "acme", teamId: "platform" },
    ],
    links: async () => [{ blocked: true, netbirdUserId: "nb1", userId: "ada" }],
    parents: async () =>
      new Map([
        ["eng", null],
        ["platform", "eng"],
      ]),
    people: async () => [
      {
        email: "ada@acme.example",
        emailVerified: true,
        id: "ada",
        organizationIds: ["acme"],
        suspended: true,
        teamIds: ["platform"],
      },
    ],
  } as unknown as NetworkAccessRepository,
);

test("a person's access names the unit an inherited group reaches them through", async () => {
  expect(await queries.person("ada")).toEqual({
    blockedByTagaroa: true,
    grants: [
      {
        groupId: "g-all",
        organizationId: "acme",
        teamId: null,
        throughTeamId: null,
      },
      {
        groupId: "g-eng",
        organizationId: "acme",
        teamId: "eng",
        throughTeamId: "platform",
      },
      {
        groupId: "g-platform",
        organizationId: "acme",
        teamId: "platform",
        throughTeamId: null,
      },
    ],
    netbirdUserId: "nb1",
  });
});

test("someone unknown has no link and no grants", async () => {
  expect(await queries.person("nobody")).toEqual({
    blockedByTagaroa: false,
    grants: [],
    netbirdUserId: null,
  });
});
