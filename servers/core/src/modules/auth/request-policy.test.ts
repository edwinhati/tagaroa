import { expect, test } from "bun:test";

import { APIError } from "better-auth/api";

import { NUL_REFUSED } from "../../platform/http/schema-validation";
import {
  bearerToken,
  disablesActiveSuperAdmin,
  refuseNul,
  removesSuperAdminRole,
  requestedRole,
  validateAdminUserUpdate,
  validatePersonalEmail,
  validateProfileUpdate,
  validateTemporaryPassword,
  validateTextFields,
} from "./request-policy";

test("reads a bearer header exactly as Better Auth's bearer plugin does", () => {
  expect(bearerToken("Bearer abc.sig")).toBe("abc.sig");
  expect(bearerToken("bearer   abc.sig  ")).toBe("abc.sig");
  expect(bearerToken("Bearer abc.s%2Bg%3D")).toBe("abc.s+g=");
  // A stray % is not an escape: the token is read as written, not a 500.
  expect(bearerToken("Bearer abc.s%g")).toBe("abc.s%g");
  // The dot is looked for before decoding, as the plugin does.
  expect(bearerToken("Bearer abc%2Esig")).toBe("");
  // Spellings the plugin ignores leave the cookie's session in charge.
  for (const header of ["Bearer\tabc.sig", "Bearerabc.sig", "Basic abc.sig"])
    expect(bearerToken(header)).toBe("");
  // So does an unsigned token, since signatures are required.
  expect(bearerToken("Bearer raw-session-token")).toBe("");
  expect(bearerToken(null)).toBe("");
});

test("holds a self-service profile update to the display name", () => {
  expect(validateProfileUpdate("/update-user", { name: " Ada " })).toEqual({
    name: "Ada",
  });
  expect(validateProfileUpdate("/admin/update-user", {})).toBeUndefined();
  expect(() =>
    validateProfileUpdate("/update-user", {
      name: "Ada",
      personalEmail: "ada@example.test",
    }),
  ).toThrow("Only your name can be changed here.");
  expect(() => validateProfileUpdate("/update-user", { name: "" })).toThrow(
    "Name is required.",
  );
});

test("validates passwords issued through admin routes", () => {
  expect(() =>
    validateTemporaryPassword("/admin/create-user", { password: "short" }),
  ).toThrow("Password must be at least 12 characters");
  expect(() =>
    validateTemporaryPassword("/admin/set-user-password", {
      newPassword: "x".repeat(257),
    }),
  ).toThrow("Password must be at most 256 characters");

  // Better Auth would issue an account with no credential to sign in with.
  for (const body of [{}, { password: 123 }, undefined])
    expect(() => validateTemporaryPassword("/admin/create-user", body)).toThrow(
      "A temporary password is required to issue an account",
    );
  // A reissue without one is Better Auth's own 400; only issuing is caught here.
  expect(() =>
    validateTemporaryPassword("/admin/set-user-password", {}),
  ).not.toThrow();

  // A route that carries no issued password is not this hook's business.
  expect(() =>
    validateTemporaryPassword("/sign-in/email", { password: "x" }),
  ).not.toThrow();
});

test("requires a deliverable personal address when an account is issued", () => {
  expect(() =>
    validatePersonalEmail("/admin/create-user", {
      data: { personalEmail: "person@personal.test" },
    }),
  ).not.toThrow();

  // The onboarding message is the only one the workspace sends to staff, and it
  // has nowhere to go without this.
  expect(() =>
    validatePersonalEmail("/admin/create-user", { data: {} }),
  ).toThrow("A personal email address is required to issue an account");
  expect(() => validatePersonalEmail("/admin/create-user", {})).toThrow(
    "A personal email address is required to issue an account",
  );
  expect(() =>
    validatePersonalEmail("/admin/create-user", {
      data: { personalEmail: "not-an-address" },
    }),
  ).toThrow("That is not a valid personal email address");

  // The workspace mailbox is exactly where the password must not go.
  expect(() =>
    validatePersonalEmail("/admin/create-user", {
      data: { personalEmail: "Person@Tagaroa.test" },
      email: "person@tagaroa.test",
    }),
  ).toThrow("must differ from the workspace address");

  // An update may leave the address alone, but not corrupt it.
  expect(() =>
    validatePersonalEmail("/admin/update-user", { data: { name: "Ana" } }),
  ).not.toThrow();
  expect(() =>
    validatePersonalEmail("/admin/update-user", {
      data: { personalEmail: "" },
    }),
  ).toThrow("That is not a valid personal email address");
  // An edit that moves both addresses carries the new sign-in one in `data`.
  expect(() =>
    validatePersonalEmail("/admin/update-user", {
      data: { email: "ana@tagaroa.test", personalEmail: "Ana@Tagaroa.test" },
      userId: "u",
    }),
  ).toThrow("must differ from the workspace address");
  expect(() =>
    validatePersonalEmail("/admin/update-user", {
      data: { email: "ana@tagaroa.test", personalEmail: "ana@personal.test" },
      userId: "u",
    }),
  ).not.toThrow();

  // A route that carries no personal address is not this hook's business.
  expect(() =>
    validatePersonalEmail("/sign-in/email", { data: { personalEmail: "x" } }),
  ).not.toThrow();
});

test("an admin update may change only the fields apps/admin edits", () => {
  for (const data of [
    { name: "Ada" },
    { email: "ada@tagaroa.test", personalEmail: "ada@personal.example" },
    { role: "helpdesk" },
  ])
    expect(() =>
      validateAdminUserUpdate("/admin/update-user", { data, userId: "u" }),
    ).not.toThrow();
  for (const data of [
    { twoFactorEnabled: false },
    { mustChangePassword: false },
    { temporaryPasswordExpiresAt: null },
    { banned: true },
    { name: "Ada", emailVerified: false },
  ])
    expect(() =>
      validateAdminUserUpdate("/admin/update-user", { data, userId: "u" }),
    ).toThrow(APIError);
  expect(() =>
    validateAdminUserUpdate("/update-user", { twoFactorEnabled: false }),
  ).not.toThrow();
});

test("an issued account carries only the fields apps/admin sets", () => {
  const issue = (data: Record<string, unknown>) => () =>
    validateAdminUserUpdate("/admin/create-user", {
      data,
      email: "ada@tagaroa.test",
      name: "Ada",
      password: "x".repeat(16),
    });
  expect(issue({ personalEmail: "ada@personal.example" })).not.toThrow();
  expect(issue({ personalEmail: "a@p.example", role: "admin" })).not.toThrow();
  expect(() =>
    validateAdminUserUpdate("/admin/create-user", { email: "a@t.test" }),
  ).not.toThrow();
  for (const data of [
    { personalEmail: "a@p.example", twoFactorEnabled: true },
    { personalEmail: "a@p.example", emailVerified: false },
    { personalEmail: "a@p.example", id: "chosen" },
  ])
    expect(issue(data)).toThrow(APIError);
});

test("reads the requested role where Better Auth reads it", () => {
  // create-user grants `role ?? data.role`, so both carry the privileged check.
  expect(requestedRole("/admin/create-user", { role: "admin" })).toBe("admin");
  expect(
    requestedRole("/admin/create-user", { data: { role: "super-admin" } }),
  ).toBe("super-admin");
  expect(
    requestedRole("/admin/create-user", {
      data: { role: "admin" },
      role: "user",
    }),
  ).toBe("user");
  expect(requestedRole("/admin/create-user", { data: {} })).toBeUndefined();
  expect(requestedRole("/admin/set-role", { role: "helpdesk" })).toBe(
    "helpdesk",
  );
  // set-role has no `data`; only its own field counts.
  expect(
    requestedRole("/admin/set-role", { data: { role: "admin" } }),
  ).toBeUndefined();
  expect(requestedRole("/admin/update-user", { data: { role: "admin" } })).toBe(
    "admin",
  );
  expect(requestedRole("/admin/ban-user", { role: "admin" })).toBeUndefined();
});

test("demotion to another privileged role still removes super-admin authority", () => {
  for (const role of [
    "admin",
    "helpdesk",
    "access-reviewer",
    "user",
    ["admin", "helpdesk"],
  ]) {
    expect(removesSuperAdminRole("super-admin", role)).toBe(true);
  }
  expect(removesSuperAdminRole("super-admin", "admin, super-admin")).toBe(
    false,
  );
  expect(removesSuperAdminRole("super-admin", ["admin", "super-admin"])).toBe(
    false,
  );
  expect(removesSuperAdminRole("admin", "user")).toBe(false);
});

test("only a write that takes an active super-admin out of service is counted", () => {
  const active = { banned: false, role: "super-admin" };
  expect(disablesActiveSuperAdmin("/admin/ban-user", {}, active)).toBe(true);
  expect(disablesActiveSuperAdmin("/admin/remove-user", {}, active)).toBe(true);
  expect(
    disablesActiveSuperAdmin("/admin/set-role", { role: "admin" }, active),
  ).toBe(true);
  expect(
    disablesActiveSuperAdmin(
      "/admin/update-user",
      { data: { role: "user" } },
      active,
    ),
  ).toBe(true);
  expect(
    disablesActiveSuperAdmin(
      "/admin/update-user",
      { data: { name: "A" } },
      active,
    ),
  ).toBe(false);
  expect(
    disablesActiveSuperAdmin("/admin/ban-user", {}, { role: "admin" }),
  ).toBe(false);

  // Already suspended, so not one of the active super-admins the count protects.
  const banned = { banned: true, role: "super-admin" };
  expect(disablesActiveSuperAdmin("/admin/remove-user", {}, banned)).toBe(
    false,
  );
  expect(
    disablesActiveSuperAdmin("/admin/set-role", { role: "user" }, banned),
  ).toBe(false);
});

test("refuses an id or address Better Auth would turn into text later", () => {
  for (const path of ["/admin/ban-user", "/organization/add-member"]) {
    for (const userId of [["id"], [["id"]], {}, 1, true, null])
      expect(() => validateTextFields(path, { userId })).toThrow(
        "userId must be text.",
      );
    for (const body of [{ userId: "id" }, {}, undefined, "text"])
      expect(() => validateTextFields(path, body)).not.toThrow();
  }
  expect(() =>
    validateTextFields("/admin/update-user", {
      data: { email: ["ana@tagaroa.test"] },
      userId: "id",
    }),
  ).toThrow("data.email must be text.");
  for (const name of [null, 5, ["Ana"], { first: "Ana" }])
    expect(() =>
      validateTextFields("/admin/update-user", {
        data: { name },
        userId: "id",
      }),
    ).toThrow("data.name must be text.");
  expect(() =>
    validateTextFields("/admin/update-user", {
      data: { email: "ana@tagaroa.test", role: ["admin"] },
      userId: "id",
    }),
  ).not.toThrow();
  // Other routes validate their own bodies.
  expect(() =>
    validateTextFields("/sign-in/email", { userId: ["id"] }),
  ).not.toThrow();
});

test("refuses a NUL anywhere Better Auth would store or look it up", () => {
  const refusal = (...values: unknown[]) => {
    try {
      refuseNul(...values);
    } catch (error) {
      return error;
    }
    return undefined;
  };
  // Body, query and route params, a key as much as a value, at any depth.
  for (const values of [
    [{ email: "ana\0@tagaroa.test" }, undefined, undefined],
    [undefined, { q: "a\0" }, undefined],
    [undefined, undefined, { id: "\0" }],
    [{ data: { "name\0": "Ana" } }, undefined, undefined],
    [{ data: { tags: [["ok", "no\0"]] } }, undefined, undefined],
  ]) {
    const error = refusal(...values);
    expect(error).toBeInstanceOf(APIError);
    expect((error as APIError).body).toMatchObject({
      code: "INVALID_REQUEST_VALUE",
      message: NUL_REFUSED,
    });
  }
  expect(
    refusal({ email: "ana@tagaroa.test", data: { n: 0 } }, {}, undefined),
  ).toBeUndefined();
});
