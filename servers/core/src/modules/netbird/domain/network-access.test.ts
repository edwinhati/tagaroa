import { describe, expect, test } from "bun:test";

import {
  type AccountLink,
  type GroupAssignment,
  type Member,
  planNetworkAccess,
  wantedGroups,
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
const member = (over: Partial<Member> = {}): Member => ({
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
  netbirdUserId: "nb1",
  userId: "u1",
};
const plan = (over: Partial<Parameters<typeof planNetworkAccess>[0]>) =>
  planNetworkAccess({
    assignments,
    groups,
    links: [linked],
    members: [member()],
    parents,
    users: [netbird()],
    ...over,
  });

describe("wantedGroups", () => {
  test("reaches down from a unit and the subsidiary, never up or sideways", () => {
    expect([...wantedGroups(member(), assignments, parents)].sort()).toEqual([
      "g-all",
      "g-eng",
      "g-platform",
    ]);
    expect(
      [
        ...wantedGroups(
          member({ teamIds: ["engineering"] }),
          assignments,
          parents,
        ),
      ].sort(),
    ).toEqual(["g-all", "g-eng"]);
  });

  test("nothing for someone outside the subsidiary", () => {
    expect(
      wantedGroups(
        member({ organizationIds: [], teamIds: [] }),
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
    expect(wantedGroups(member({ teamIds: ["a"] }), [], loop).size).toBe(0);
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

  test("skips a group deleted in NetBird", () => {
    const { changes } = plan({
      groups: groups.filter((g) => g.id !== "g-eng"),
    });
    expect(changes[0]!.after.groups.sort()).toEqual(["g-all", "g-platform"]);
  });

  test("links a new NetBird user by verified email only", () => {
    expect(plan({ links: [] }).links).toEqual([linked]);
    expect(
      plan({ links: [], members: [member({ emailVerified: false })] }),
    ).toEqual({ changes: [], links: [] });
    expect(
      plan({
        links: [],
        users: [netbird(), netbird({ id: "nb2", email: "ADA@acme.example" })],
      }).links,
    ).toEqual([]);
  });

  test("a stored link wins over a changed email", () => {
    const { changes } = plan({
      members: [member({ email: "someone-else@acme.example" })],
    });
    expect(changes[0]!.userId).toBe("u1");
  });

  test("blocks a suspended member, and unblocks only what it blocked", () => {
    const suspended = plan({ members: [member({ suspended: true })] });
    expect(suspended.links).toEqual([{ ...linked, blocked: true }]);
    expect(suspended.changes[0]!.after.blocked).toBe(true);

    const restored = plan({
      links: [{ ...linked, blocked: true }],
      users: [
        netbird({ blocked: true, groups: ["g-all", "g-eng", "g-platform"] }),
      ],
    });
    expect(restored.links).toEqual([linked]);
    expect(restored.changes[0]!.after.blocked).toBe(false);

    const blockedByHand = plan({
      users: [
        netbird({ blocked: true, groups: ["g-all", "g-eng", "g-platform"] }),
      ],
    });
    expect(blockedByHand).toEqual({ changes: [], links: [] });

    const suspendedWhileBlocked = plan({
      members: [member({ suspended: true })],
      users: [
        netbird({ blocked: true, groups: ["g-all", "g-eng", "g-platform"] }),
      ],
    });
    expect(suspendedWhileBlocked).toEqual({ changes: [], links: [] });
  });
});
