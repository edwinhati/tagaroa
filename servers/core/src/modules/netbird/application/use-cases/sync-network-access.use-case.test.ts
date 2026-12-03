import { describe, expect, mock, spyOn, test } from "bun:test";

import { Logger } from "@nestjs/common";

import type { AuditTrail } from "../../../audit/application/audit.facade";
import type { AccountLink, Person } from "../../domain/network-access";
import type {
  NetworkDirectory,
  NetworkUser,
} from "../../domain/network-directory.port";
import type { NetworkAccessRepository } from "../../domain/repositories/network-access.repository";
import { SyncNetworkAccessUseCase } from "./sync-network-access.use-case";

spyOn(Logger.prototype, "warn").mockImplementation(() => {});

const person = (id: string, over: Partial<Person> = {}): Person => ({
  email: `${id}@acme.example`,
  emailVerified: true,
  id,
  organizationIds: ["acme"],
  suspended: false,
  teamIds: [],
  ...over,
});
const user = (id: string, over: Partial<NetworkUser> = {}): NetworkUser => ({
  blocked: false,
  email: `${id}@acme.example`,
  groups: ["g-all"],
  id: `nb-${id}`,
  role: "user",
  ...over,
});
const link = (id: string, over: Partial<AccountLink> = {}): AccountLink => ({
  blocked: false,
  granted: ["g-all"],
  netbirdUserId: `nb-${id}`,
  userId: id,
  ...over,
});

const setup = (
  input: { links: AccountLink[]; people: Person[]; users: NetworkUser[] },
  over: {
    people?: () => Promise<Person[]>;
    update?: (user: NetworkUser) => Promise<void>;
    users?: () => Promise<NetworkUser[]>;
  } = {},
) => {
  const order: string[] = [];
  const saveLinks = mock(async (links: AccountLink[]) => {
    if (links.length) order.push("save");
  });
  const update = mock(async (next: NetworkUser) => {
    order.push(`update ${next.id}`);
    await over.update?.(next);
  });
  const recordPass = mock(async (_failure: string | null) => {});
  const record = mock<AuditTrail["record"]>(async () => {});
  const sync = new SyncNetworkAccessUseCase(
    {
      groups: async () => [{ id: "g-all", name: "Everyone" }],
      update,
      users: over.users ?? (async () => input.users),
    } as unknown as NetworkDirectory,
    {
      assignments: async () => [
        { groupId: "g-all", organizationId: "acme", teamId: null },
      ],
      links: async () => input.links,
      parents: async () => new Map(),
      people: over.people ?? (async () => input.people),
      recordPass,
      saveLinks,
    } as unknown as NetworkAccessRepository,
    { record, recent: async () => [] },
  );
  return { order, record, recordPass, saveLinks, sync, update };
};

const refuse = async () => {
  throw new Error("NetBird answered 503 for /api/users/nb-ada");
};

describe("SyncNetworkAccessUseCase", () => {
  test("a block is recorded as ours before NetBird is asked for it", async () => {
    const { order, record, saveLinks, sync } = setup({
      links: [link("ada")],
      people: [person("ada", { suspended: true })],
      users: [user("ada")],
    });
    await sync.execute();
    expect(order).toEqual(["save", "update nb-ada"]);
    expect(saveLinks).toHaveBeenCalledWith([link("ada", { blocked: true })]);
    expect(record.mock.calls).toEqual([
      [
        {
          actorId: null,
          detail: "NetBird user nb-ada: blocked (suspended)",
          targetUserId: "ada",
          type: "netbird.user.updated",
        },
      ],
    ]);
  });

  test("an unblock is forgotten only after NetBird took it", async () => {
    const restored = {
      links: [link("ada", { blocked: true })],
      people: [person("ada")],
      users: [user("ada", { blocked: true })],
    };
    const taken = setup(restored);
    await taken.sync.execute();
    expect(taken.order).toEqual(["update nb-ada", "save"]);
    expect(taken.saveLinks).toHaveBeenLastCalledWith([link("ada")]);

    const refused = setup(restored, { update: refuse });
    await expect(refused.sync.execute()).rejects.toThrow("1 user");
    expect(refused.order).toEqual(["update nb-ada"]);
    expect(refused.record).not.toHaveBeenCalled();
  });

  test("one refused user fails the pass but not the others", async () => {
    const { record, recordPass, sync, update } = setup(
      {
        links: [link("ada"), link("grace")],
        people: [
          person("ada", { suspended: true }),
          person("grace", { suspended: true }),
        ],
        users: [user("ada"), user("grace")],
      },
      { update: async ({ id }) => (id === "nb-ada" ? refuse() : undefined) },
    );
    await expect(sync.execute()).rejects.toThrow();
    expect(update).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenCalledTimes(1);
    expect(recordPass.mock.calls).toEqual([
      ["NetBird refused to update 1 user."],
    ]);
  });

  test("the trail says which group was added through what, and which was removed and why", async () => {
    const gained = setup({
      links: [link("ada", { granted: [] })],
      people: [person("ada")],
      users: [user("ada", { groups: [] })],
    });
    await gained.sync.execute();
    expect(gained.record.mock.calls[0]?.[0].detail).toBe(
      "NetBird user nb-ada: +Everyone (via subsidiary acme)",
    );

    const left = setup({
      links: [link("ada")],
      people: [person("ada", { organizationIds: [] })],
      users: [user("ada")],
    });
    await left.sync.execute();
    expect(left.record.mock.calls[0]?.[0].detail).toBe(
      "NetBird user nb-ada: -Everyone (no longer reached)",
    );
  });

  test("a deleted account loses its groups and is blocked, and the trail names no person", async () => {
    const { record, sync, update } = setup({
      links: [link("ada", { userId: null })],
      people: [],
      users: [user("ada")],
    });
    await sync.execute();
    expect(update.mock.calls[0]?.[0]).toMatchObject({
      blocked: true,
      groups: [],
      id: "nb-ada",
    });
    expect(record.mock.calls).toEqual([
      [
        {
          actorId: null,
          detail:
            "NetBird user nb-ada: -Everyone (account deleted) blocked (account deleted)",
          targetUserId: undefined,
          type: "netbird.user.updated",
        },
      ],
    ]);
  });

  test("a link made by email is recorded once, and a good pass clears the failure", async () => {
    const { record, recordPass, sync } = setup({
      links: [],
      people: [person("ada")],
      users: [user("ada")],
    });
    await sync.execute();
    expect(record.mock.calls).toEqual([
      [
        {
          actorId: null,
          detail: "NetBird user nb-ada",
          targetUserId: "ada",
          type: "netbird.account.linked",
        },
      ],
    ]);
    expect(recordPass.mock.calls).toEqual([[null]]);
  });

  test("a NetBird that cannot be read changes nothing", async () => {
    const { recordPass, saveLinks, sync, update } = setup(
      { links: [], people: [person("ada")], users: [] },
      {
        users: async () => {
          throw new DOMException("timed out", "TimeoutError");
        },
      },
    );
    await expect(sync.execute()).rejects.toThrow();
    expect(saveLinks).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(recordPass.mock.calls).toEqual([
      ["NetBird did not answer in time."],
    ]);
  });

  test("a database error's own words are not kept", async () => {
    const { recordPass, sync } = setup(
      { links: [], people: [], users: [] },
      {
        people: async () => {
          throw new Error('duplicate key (email)=("ada@acme.example")');
        },
      },
    );
    await expect(sync.execute()).rejects.toThrow();
    expect(recordPass.mock.calls).toEqual([
      ["The pass failed inside Tagaroa."],
    ]);
  });
});
