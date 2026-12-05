import { describe, expect, test } from "bun:test";

import {
  type AccountLink,
  type GroupAssignment,
  type Person,
  planNetworkAccess,
  grantsFor,
} from "./network-access";
import type { NetworkUser } from "./network-directory.port";

// engineering → platform; sales is beside engineering.
const parents = new Map<string, string | null>([
  ["engineering", null],
  ["platform", "engineering"],
  ["sales", null],
]);
const assignments: GroupAssignment[] = [
  { groupId: "g-all", organizationId: "acme", teamId: null },
  { groupId: "g-eng", organizationId: "acme", teamId: "engineering" },
  { groupId: "g-platform", organizationId: "acme", teamId: "platform" },
  { groupId: "g-sales", organizationId: "acme", teamId: "sales" },
];
const groups = ["g-all", "g-eng", "g-platform", "g-sales", "g-hand"].map(
  (id) => ({ id, name: id }),
);
const person = (over: Partial<Person> = {}): Person => ({
  email: "ada@acme.example",
  emailVerified: true,
  id: "u1",
  organizationIds: ["acme"],
  suspended: false,
  teamIds: ["platform"],
  ...over,
});
const netbird = (over: Partial<NetworkUser> = {}): NetworkUser => ({
  blocked: false,
  email: "ada@acme.example",
  groups: [],
  id: "nb1",
  role: "user",
  ...over,
});
const linked: AccountLink = {
  blocked: false,
  granted: ["g-all", "g-eng", "g-platform"],
  netbirdUserId: "nb1",
  userId: "u1",
};
const plan = (over: Partial<Parameters<typeof planNetworkAccess>[0]>) =>
  planNetworkAccess({
    assignments,
    groups,
    links: [linked],
    people: [person()],
    parents,
    users: [netbird()],
    ...over,
  });

const groupsOf = (...args: Parameters<typeof grantsFor>) =>
  new Set(grantsFor(...args).map((grant) => grant.groupId));

describe("grantsFor", () => {
  test("reaches down from a unit and the subsidiary, never up or sideways", () => {
    expect([...groupsOf(person(), assignments, parents)].sort()).toEqual([
      "g-all",
      "g-eng",
      "g-platform",
    ]);
    expect(
      [
        ...groupsOf(person({ teamIds: ["engineering"] }), assignments, parents),
      ].sort(),
    ).toEqual(["g-all", "g-eng"]);
  });

  test("nothing for someone outside the subsidiary", () => {
    expect(
      groupsOf(
        person({ organizationIds: [], teamIds: [] }),
        assignments,
        parents,
      ).size,
    ).toBe(0);
  });

  test("a loop in the tree does not hang it", () => {
    const loop = new Map([
      ["a", "b"],
      ["b", "a"],
    ]);
    expect(groupsOf(person({ teamIds: ["a"] }), [], loop).size).toBe(0);
  });
});

describe("planNetworkAccess", () => {
  test("sets managed groups and keeps hand-managed ones", () => {
    const { changes } = plan({
      users: [netbird({ groups: ["g-hand", "g-sales"] })],
    });
    expect(changes).toHaveLength(1);
    expect(changes[0]!.after.groups.sort()).toEqual([
      "g-all",
      "g-eng",
      "g-hand",
      "g-platform",
    ]);
  });

  test("changes nothing when NetBird already matches", () => {
    const { changes, links } = plan({
      users: [netbird({ groups: ["g-platform", "g-all", "g-eng"] })],
    });
    expect(changes).toEqual([]);
    expect(links).toEqual([]);
  });

  test("takes away a group it gave once nothing assigns it, and forgets it after", () => {
    const unassigned = { assignments: assignments.slice(0, 1) };
    const held = plan({
      ...unassigned,
      users: [netbird({ groups: ["g-all", "g-eng", "g-hand", "g-platform"] })],
    });
    expect(held.changes[0]!.after.groups.sort()).toEqual(["g-all", "g-hand"]);
    // Kept until NetBird no longer has it, so a refused update is tried again.
    expect(held.links).toEqual([]);

    const gone = plan({
      ...unassigned,
      users: [netbird({ groups: ["g-all", "g-hand"] })],
    });
    expect(gone.changes).toEqual([]);
    expect(gone.links).toEqual([{ ...linked, granted: ["g-all"] }]);

    // Added by hand afterwards, it is nobody's but the hand's.
    expect(
      plan({
        ...unassigned,
        links: [{ ...linked, granted: ["g-all"] }],
        users: [netbird({ groups: ["g-all", "g-eng"] })],
      }),
    ).toEqual({ changes: [], links: [] });
  });

  test("records what it gave before sending it", () => {
    expect(
      plan({ links: [{ ...linked, granted: [] }] }).links[0]!.granted.sort(),
    ).toEqual(["g-all", "g-eng", "g-platform"]);
  });

  test("skips a group deleted in NetBird", () => {
    const { changes } = plan({
      groups: groups.filter((g) => g.id !== "g-eng"),
    });
    expect(changes[0]!.after.groups.sort()).toEqual(["g-all", "g-platform"]);
  });

  test("links a new NetBird user by verified email only", () => {
    expect(plan({ links: [] }).links).toEqual([linked]);
    expect(
      plan({ links: [], people: [person({ emailVerified: false })] }),
    ).toEqual({ changes: [], links: [] });
  });

  test("links and governs every NetBird user with the person's email", () => {
    const both = plan({
      links: [],
      people: [person({ suspended: true })],
      users: [netbird(), netbird({ id: "nb2", email: "ADA@acme.example" })],
    });
    expect(both.links).toEqual([
      { ...linked, blocked: true },
      { ...linked, blocked: true, netbirdUserId: "nb2" },
    ]);
    expect(both.changes.map((change) => change.after.blocked)).toEqual([
      true,
      true,
    ]);
  });

  test("a stored link wins over a changed email", () => {
    const { changes } = plan({
      people: [person({ email: "someone-else@acme.example" })],
    });
    expect(changes[0]!.userId).toBe("u1");
  });

  test("blocks a suspended person, and unblocks only what it blocked", () => {
    const suspended = plan({ people: [person({ suspended: true })] });
    expect(suspended.links).toEqual([{ ...linked, blocked: true }]);
    expect(suspended.changes[0]!.after.blocked).toBe(true);
    expect(suspended.changes[0]!.lifted).toBeNull();

    const restored = plan({
      links: [{ ...linked, blocked: true }],
      users: [
        netbird({ blocked: true, groups: ["g-all", "g-eng", "g-platform"] }),
      ],
    });
    // Still ours until NetBird takes the unblock, so one that fails is tried again.
    expect(restored.links).toEqual([]);
    expect(restored.changes[0]!.after.blocked).toBe(false);
    expect(restored.changes[0]!.lifted).toEqual(linked);

    // NetBird took it but the save after it was lost: nothing is left to send.
    const alreadyLifted = plan({
      links: [{ ...linked, blocked: true }],
      users: [netbird({ groups: ["g-all", "g-eng", "g-platform"] })],
    });
    expect(alreadyLifted).toEqual({ changes: [], links: [linked] });

    const blockedByHand = plan({
      users: [
        netbird({ blocked: true, groups: ["g-all", "g-eng", "g-platform"] }),
      ],
    });
    expect(blockedByHand).toEqual({ changes: [], links: [] });

    const suspendedWhileBlocked = plan({
      people: [person({ suspended: true })],
      users: [
        netbird({ blocked: true, groups: ["g-all", "g-eng", "g-platform"] }),
      ],
    });
    expect(suspendedWhileBlocked).toEqual({ changes: [], links: [] });
  });

  test("a deleted account's NetBird user is blocked, stripped and never relinked", () => {
    const deleted = { ...linked, granted: ["g-all"], userId: null };
    const { changes, links } = plan({
      links: [deleted],
      users: [netbird({ groups: ["g-all", "g-hand"] })],
    });
    expect(links).toEqual([{ ...deleted, blocked: true }]);
    expect(changes[0]!.userId).toBeNull();
    expect(changes[0]!.after).toMatchObject({
      blocked: true,
      groups: ["g-hand"],
    });
    // The same email on a new account does not take over that NetBird user.
    expect(
      plan({ links: [deleted], people: [person({ id: "u2" })] }).links,
    ).toEqual([{ ...deleted, blocked: true, granted: [] }]);
  });

  test("NetBird's owner is never changed", () => {
    expect(
      plan({
        people: [person({ suspended: true })],
        users: [netbird({ role: "owner" })],
      }).changes,
    ).toEqual([]);
  });

  test("each change carries the assignments that give its groups", () => {
    const { changes } = plan({});
    expect(changes[0]!.grants.map((grant) => grant.groupId).sort()).toEqual([
      "g-all",
      "g-eng",
      "g-platform",
    ]);
  });

  test("a suspension still standing blocks again a NetBird user unblocked by hand", () => {
    const { changes, links } = plan({
      links: [{ ...linked, blocked: true }],
      people: [person({ suspended: true })],
      users: [netbird({ groups: ["g-all", "g-eng", "g-platform"] })],
    });
    // Still recorded as Tagaroa's block, so a later restore lifts it.
    expect(links).toEqual([]);
    expect(changes).toHaveLength(1);
    expect(changes[0]!.after.blocked).toBe(true);
    expect(changes[0]!.lifted).toBeNull();
  });

  test("a link whose NetBird user or account is gone changes nothing", () => {
    expect(plan({ users: [] })).toEqual({ changes: [], links: [] });
    expect(
      plan({ people: [person({ email: "other@acme.example", id: "u2" })] }),
    ).toEqual({ changes: [], links: [] });
  });
});
