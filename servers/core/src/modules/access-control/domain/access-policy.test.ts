import { describe, expect, test } from "bun:test";

import { isPermissionKey } from "@repo/contracts/access-control";

import {
  permissionsArePrivileged,
  scopesForPermissions,
} from "./access-policy";

describe("business access policy", () => {
  test("recognizes only code-owned permissions", () => {
    expect(isPermissionKey("domain:administer")).toBe(true);
    expect(isPermissionKey("domain:anything")).toBe(false);
  });

  // `key in PERMISSION_CATALOG` would accept these, and `scopesForPermissions`
  // would then read `.scopes` of a function and throw instead of refusing.
  test.each(["constructor", "toString", "__proto__", "hasOwnProperty"])(
    "refuses the inherited name %p",
    (name) => {
      expect(isPermissionKey(name)).toBe(false);
    },
  );

  test("derives privilege and assignable scopes from permissions", () => {
    expect(permissionsArePrivileged(["domain:administer"])).toBe(true);
    expect(scopesForPermissions(["domain:administer"])).toEqual([
      "subsidiary",
      "team",
    ]);
  });

  // `every` over no permissions is true, so without the guard an empty role
  // would be assignable at every scope; createRole refuses on this `[]`.
  test("no permissions share no scope and grant nothing privileged", () => {
    expect(scopesForPermissions([])).toEqual([]);
    expect(permissionsArePrivileged([])).toBe(false);
  });
});
