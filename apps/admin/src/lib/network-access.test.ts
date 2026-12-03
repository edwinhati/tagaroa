import { afterEach, describe, expect, spyOn, test } from "bun:test";

import { CORE_URL } from "@repo/shell/urls";

import { assignNetworkGroups, groupsOf } from "./network-access";

function stubFetch(response: Response) {
  return spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(async () => response, {
      preconnect: globalThis.fetch.preconnect,
    }),
  );
}

let fetcher: ReturnType<typeof stubFetch> | undefined;
afterEach(() => fetcher?.mockRestore());

describe("groupsOf", () => {
  const assignments = [
    { groupId: "g-all", organizationId: "acme", teamId: null },
    { groupId: "g-eng", organizationId: "acme", teamId: "eng" },
    { groupId: "g-other", organizationId: "other", teamId: null },
  ];

  test("a subsidiary's own groups, not its units'", () => {
    expect(groupsOf(assignments, "acme", null)).toEqual(["g-all"]);
  });

  test("a unit's own groups", () => {
    expect(groupsOf(assignments, "acme", "eng")).toEqual(["g-eng"]);
    expect(groupsOf(assignments, "acme", "sales")).toEqual([]);
  });
});

describe("assignNetworkGroups", () => {
  test("replaces the scope's groups in one PUT", async () => {
    fetcher = stubFetch(Response.json({ data: null }));

    await assignNetworkGroups({
      groupIds: ["g-eng"],
      organizationId: "acme",
      teamId: "eng",
    });

    const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${CORE_URL}/api/netbird/assignments`);
    expect(init.method).toBe("PUT");
    expect(JSON.parse(String(init.body))).toEqual({
      groupIds: ["g-eng"],
      organizationId: "acme",
      teamId: "eng",
    });
  });
});
