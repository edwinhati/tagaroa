import { expect, test } from "bun:test";

import { ServiceUnavailableException } from "@nestjs/common";

import type { NetworkDirectory } from "../domain/network-directory.port";
import type { NetworkAccessRepository } from "../domain/repositories/network-access.repository";
import { NetworkAccessQueries } from "./network-access.queries";
import { NOT_CONFIGURED } from "./use-cases/assign-groups.use-case";

const queries = new NetworkAccessQueries(
  { configured: true } as NetworkDirectory,
  {
    assignments: async () => [
      { groupId: "g-all", organizationId: "acme", teamId: null },
      { groupId: "g-eng", organizationId: "acme", teamId: "eng" },
      { groupId: "g-platform", organizationId: "acme", teamId: "platform" },
    ],
    links: async () => [
      { blocked: true, netbirdUserId: "nb1", userId: "ada" },
      { blocked: false, netbirdUserId: "nb2", userId: "ada" },
      { blocked: false, netbirdUserId: "nb3", userId: "bob" },
    ],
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

test("a person's access lists their NetBird users and names the unit an inherited group reaches them through", async () => {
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
    netbirdUserIds: ["nb1", "nb2"],
  });
});

test("someone unknown has no link and no grants", async () => {
  expect(await queries.person("nobody")).toEqual({
    blockedByTagaroa: false,
    grants: [],
    netbirdUserIds: [],
  });
});

test("NetBird's groups are refused with a 503 until NetBird is configured", async () => {
  const unconfigured = new NetworkAccessQueries(
    {
      configured: false,
      groups: async () => {
        throw new Error("NetBird must not be called");
      },
    } as unknown as NetworkDirectory,
    {} as NetworkAccessRepository,
  );
  expect(() => unconfigured.groups()).toThrow(ServiceUnavailableException);
  expect(() => unconfigured.groups()).toThrow(NOT_CONFIGURED);
});

test("the status says whether NetBird is configured beside the last pass", async () => {
  const status = new NetworkAccessQueries(
    { configured: false } as NetworkDirectory,
    {
      status: async () => ({
        failedAt: null,
        failure: null,
        succeededAt: null,
      }),
    } as unknown as NetworkAccessRepository,
  );
  expect(await status.status()).toEqual({
    configured: false,
    failedAt: null,
    failure: null,
    succeededAt: null,
  });
});
