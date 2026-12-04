import { describe, expect, test } from "bun:test";

import { assignGroupsBody } from "./netbird";

const valid = { groupIds: ["g-eng"], organizationId: "acme", teamId: "eng" };

const message = (input: unknown) => {
  const result = assignGroupsBody.safeParse(input);
  return result.success ? undefined : result.error.issues[0]!.message;
};

describe("assignGroupsBody", () => {
  test("a null unit is the whole subsidiary, and no groups takes them all away", () => {
    expect(assignGroupsBody.parse(valid)).toEqual(valid);
    const cleared = { ...valid, groupIds: [], teamId: null };
    expect(assignGroupsBody.parse(cleared)).toEqual(cleared);
  });

  // Left out, a unit must not be read as null: that would replace the groups of
  // everyone in the subsidiary.
  test("a unit left out or blank is refused, never taken as the subsidiary", () => {
    const { teamId: _, ...withoutUnit } = valid;
    expect(message(withoutUnit)).toBe("Unit is required.");
    expect(message({ ...valid, teamId: "" })).toBe("Unit is required.");
    expect(message({ ...valid, teamId: "  " })).toBe("Unit is required.");
  });

  test("a missing subsidiary, or groups that are not a list of IDs, is a sentence", () => {
    expect(message({ ...valid, organizationId: "" })).toBe(
      "Subsidiary is required.",
    );
    for (const groupIds of [undefined, null, "g-eng"])
      expect(message({ ...valid, groupIds })).toBe("Choose NetBird groups.");
    for (const group of ["", 7, null])
      expect(message({ ...valid, groupIds: [group] })).toBe(
        "Group is required.",
      );
  });

  test("takes fifty groups and no more", () => {
    const groups = (count: number) =>
      Array.from({ length: count }, (_, index) => `g-${index}`);
    expect(message({ ...valid, groupIds: groups(50) })).toBeUndefined();
    expect(message({ ...valid, groupIds: groups(51) })).toBe(
      "Choose at most 50 groups.",
    );
  });

  test("a body that is not an object is a 400 sentence, not a crash", () => {
    for (const body of [undefined, null, "nope", []])
      expect(message(body)).toBe("Request body must be a JSON object.");
  });
});
