import "reflect-metadata";
import { expect, test } from "bun:test";

import type { ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ExecutionContextHost } from "@nestjs/core/helpers/execution-context-host";
import { AllowAnonymous, Roles } from "@thallesp/nestjs-better-auth";

import { SessionOnly } from "../../../platform/http/session-only.decorator";
import { AccessControlGuard } from "./access-control.guard";
import { RequiresPermission } from "./requires-permission.decorator";

class Routes {
  undeclared() {}
  @AllowAnonymous()
  public() {}
  @SessionOnly()
  me() {}
  @Roles(["admin"])
  admin() {}
  @RequiresPermission({
    permission: "domain:administer",
    organizationParam: "organizationId",
    teamParam: "teamId",
  })
  configure() {}
  @RequiresPermission({
    permission: "domain:administer",
    organizationParam: "organizationId",
  })
  configureSubsidiary() {}
}

const context = (method: keyof Routes, request: unknown): ExecutionContext =>
  new ExecutionContextHost([request], Routes, Routes.prototype[method]);

const session = {
  user: { id: "person", role: "user" },
  session: { id: "session", createdAt: new Date() },
};

test("undeclared routes deny even signed-in administrators; public and self routes are explicit", async () => {
  const guard = new AccessControlGuard(new Reflector(), {
    can: async () => true,
  });
  await expect(
    guard.canActivate(
      context("undeclared", {
        session: { ...session, user: { id: "admin", role: "admin" } },
      }),
    ),
  ).rejects.toThrow("You do not have access");
  expect(await guard.canActivate(context("public", {}))).toBe(true);
  await expect(guard.canActivate(context("me", {}))).rejects.toThrow(
    "You do not have access",
  );
  expect(await guard.canActivate(context("me", { session }))).toBe(true);
  await expect(
    guard.canActivate(context("admin", { session })),
  ).rejects.toThrow("You do not have access");
  expect(
    await guard.canActivate(
      context("admin", {
        session: { ...session, user: { id: "admin", role: "admin" } },
      }),
    ),
  ).toBe(true);
});

test("resource routes require all scope parameters and a successful server decision", async () => {
  const decisions: unknown[] = [];
  const guard = new AccessControlGuard(new Reflector(), {
    can: async (input) => {
      decisions.push(input);
      return false;
    },
  });
  await expect(
    guard.canActivate(
      context("configure", {
        session,
        params: { organizationId: "subsidiary" },
      }),
    ),
  ).rejects.toThrow("You do not have access");
  expect(decisions).toEqual([]);
  await expect(
    guard.canActivate(
      context("configure", {
        session,
        params: { organizationId: "subsidiary", teamId: "team" },
      }),
    ),
  ).rejects.toThrow("You do not have access");
  expect(decisions).toMatchObject([
    {
      operator: { id: "person", sessionId: "session" },
      organizationId: "subsidiary",
      teamId: "team",
      permission: "domain:administer",
    },
  ]);
});

test("an allowed decision admits the request; a subsidiary-wide route asks with no team", async () => {
  const decisions: unknown[] = [];
  const guard = new AccessControlGuard(new Reflector(), {
    can: async (input) => {
      decisions.push(input);
      return true;
    },
  });
  expect(
    await guard.canActivate(
      context("configure", {
        session,
        params: { organizationId: "subsidiary", teamId: "team" },
      }),
    ),
  ).toBe(true);
  // A team id in the URL is not the scope of a route that names none.
  expect(
    await guard.canActivate(
      context("configureSubsidiary", {
        session,
        params: { organizationId: "subsidiary", teamId: "team" },
      }),
    ),
  ).toBe(true);
  expect(decisions).toMatchObject([
    { organizationId: "subsidiary", teamId: "team" },
    { organizationId: "subsidiary", teamId: null },
  ]);
});

test("a resource route refuses a session without an id before asking the server", async () => {
  const decisions: unknown[] = [];
  const guard = new AccessControlGuard(new Reflector(), {
    can: async (input) => {
      decisions.push(input);
      return true;
    },
  });
  for (const request of [
    { session: { user: session.user }, params: { organizationId: "s" } },
    { session: { session: session.session }, params: { organizationId: "s" } },
    { params: { organizationId: "s" } },
  ]) {
    await expect(
      guard.canActivate(context("configureSubsidiary", request)),
    ).rejects.toThrow("You do not have access");
  }
  expect(decisions).toEqual([]);
});

test("a role route admits any role the comma-separated column holds", async () => {
  const guard = new AccessControlGuard(new Reflector(), {
    can: async () => true,
  });
  expect(
    await guard.canActivate(
      context("admin", {
        session: { ...session, user: { id: "a", role: "user, admin" } },
      }),
    ),
  ).toBe(true);
  // A role route is not a session route: a role without an id is refused.
  await expect(
    guard.canActivate(
      context("admin", { session: { user: { role: "admin" } } }),
    ),
  ).rejects.toThrow("You do not have access");
});
