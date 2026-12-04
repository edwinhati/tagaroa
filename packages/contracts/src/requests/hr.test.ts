import { describe, expect, test } from "bun:test";

import { linkCompanyBody } from "./hr";

const valid = { company: "Tagaroa Cloud", organizationId: "acme" };

const message = (input: unknown) => {
  const result = linkCompanyBody.safeParse(input);
  return result.success ? undefined : result.error.issues[0]!.message;
};

describe("linkCompanyBody", () => {
  test("a company links the subsidiary, and null stops syncing it", () => {
    expect(linkCompanyBody.parse(valid)).toEqual(valid);
    expect(linkCompanyBody.parse({ ...valid, company: null })).toEqual({
      ...valid,
      company: null,
    });
  });

  // Left out, a company must not be read as null: that would stop syncing the subsidiary.
  test("a company left out or blank is refused, never taken as unlinking", () => {
    const { company: _, ...withoutCompany } = valid;
    expect(message(withoutCompany)).toBe("Company is required.");
    expect(message({ ...valid, company: " " })).toBe("Company is required.");
  });

  test("a missing subsidiary is a sentence", () => {
    expect(message({ ...valid, organizationId: "" })).toBe(
      "Subsidiary is required.",
    );
  });
});
