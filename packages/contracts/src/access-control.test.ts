import { expect, test } from "bun:test";

import { isPermissionKey, PERMISSION_CATALOG } from "./access-control";

test("knows every catalogued permission by its key", () => {
  for (const key of Object.keys(PERMISSION_CATALOG))
    expect(isPermissionKey(key)).toBe(true);
});

test("an inherited name is no permission", () => {
  // `in` would accept these, and a stored role would then hold `constructor`.
  for (const name of ["constructor", "__proto__", "toString", "hasOwnProperty"])
    expect(isPermissionKey(name)).toBe(false);
});

test("an unknown or differently spelled key is no permission", () => {
  for (const name of [
    "",
    "domain:read",
    "Domain:administer",
    "domain:administer ",
  ])
    expect(isPermissionKey(name)).toBe(false);
});
