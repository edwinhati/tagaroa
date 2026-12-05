import { expect, test } from "bun:test";

import { ForbiddenException } from "@nestjs/common";
import type { AuthService } from "@thallesp/nestjs-better-auth";

import type { AuditTrail } from "../audit/application/audit.facade";
import type { RecordEventInput } from "../audit/domain/entities/audit-event.entity";
import { AccountLifecycleFacade } from "./account-lifecycle.facade";
import type { Auth } from "./auth";
import type { IdentityOperationsService } from "./identity-operations.service";

/** The facade against a Better Auth whose adapter and `createUser` are given. */
const facade = ({
  createUser = async () => ({}),
  byEmail = async () => null,
  byId = async () => null,
  retire = async () => undefined,
}: {
  createUser?: (input: { body: Record<string, unknown> }) => Promise<unknown>;
  byEmail?: (email: string) => Promise<unknown>;
  byId?: (id: string) => Promise<unknown>;
  retire?: IdentityOperationsService["retire"];
} = {}) => {
  const audited: RecordEventInput[] = [];
  const lifecycle = new AccountLifecycleFacade(
    {
      api: { createUser },
      instance: {
        $context: Promise.resolve({
          internalAdapter: { findUserByEmail: byEmail, findUserById: byId },
        }),
      },
    } as unknown as AuthService<Auth>,
    { retire } as unknown as IdentityOperationsService,
    {
      record: async (event: RecordEventInput) => {
        audited.push(event);
      },
    } as unknown as AuditTrail,
  );
  return { audited, lifecycle };
};

const issueInput = {
  email: "ana@tagaroa.com",
  name: "Ana",
  personalEmail: "ana@example.com",
  source: "Frappe HR HR-EMP-00001",
};

test("an account reads as its id, its suspension and whether it is privileged", async () => {
  const { lifecycle } = facade({
    byEmail: async () => ({
      user: { banned: true, id: "u-1", role: "admin" },
    }),
    byId: async () => ({ banned: null, id: "u-2", role: "user" }),
  });

  expect(await lifecycle.byEmail("ana@tagaroa.com")).toEqual({
    banned: true,
    id: "u-1",
    privileged: true,
  });
  // A NULL `banned` is an account that was never suspended.
  expect(await lifecycle.byId("u-2")).toEqual({
    banned: false,
    id: "u-2",
    privileged: false,
  });
});

test("a timed ban that lapsed is not a suspension, one still running is", async () => {
  const banned = (banExpires: Date) =>
    facade({
      byId: async () => ({ banExpires, banned: true, id: "u", role: "user" }),
    }).lifecycle.byId("u");

  expect(await banned(new Date(Date.now() - 1000))).toMatchObject({
    banned: false,
  });
  expect(await banned(new Date(Date.now() + 60_000))).toMatchObject({
    banned: true,
  });
});

test("a ban expiry read back as text counts too, and unreadable text keeps the ban", async () => {
  const banned = (banExpires: string) =>
    facade({
      byId: async () => ({ banExpires, banned: true, id: "u", role: "user" }),
    }).lifecycle.byId("u");

  expect(await banned(new Date(Date.now() - 1000).toISOString())).toMatchObject(
    { banned: false },
  );
  expect(
    await banned(new Date(Date.now() + 60_000).toISOString()),
  ).toMatchObject({ banned: true });
  expect(await banned("not a date")).toMatchObject({ banned: true });
});

test("no account, or a row without an id, reads as nobody", async () => {
  expect(await facade().lifecycle.byId("missing")).toBeNull();
  expect(await facade().lifecycle.byEmail("missing@tagaroa.com")).toBeNull();
  expect(
    await facade({ byId: async () => ({ role: "user" }) }).lifecycle.byId("x"),
  ).toBeNull();
});

test("an account with no role, or a role list holding an admin role, reads correctly", async () => {
  expect(
    await facade({
      byId: async () => ({ id: "u", role: null }),
    }).lifecycle.byId("u"),
  ).toMatchObject({ privileged: false });
  expect(
    await facade({
      byId: async () => ({ id: "u", role: "user,super-admin" }),
    }).lifecycle.byId("u"),
  ).toMatchObject({ privileged: true });
});

test("issuing creates an ordinary account with a strong unseen password and audits no actor", async () => {
  const bodies: Record<string, unknown>[] = [];
  const { audited, lifecycle } = facade({
    createUser: async ({ body }) => {
      bodies.push(body);
      return { onboarding: { queued: true }, user: { id: "new" } };
    },
  });

  expect(await lifecycle.issue(issueInput)).toEqual({
    id: "new",
    onboardingQueued: true,
  });
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).toMatchObject({
    data: { personalEmail: "ana@example.com" },
    email: "ana@tagaroa.com",
    name: "Ana",
    role: "user",
  });
  expect(String(bodies[0]!.password)).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(audited).toEqual([
    {
      actorId: null,
      detail: "ana@tagaroa.com from Frappe HR HR-EMP-00001",
      targetUserId: "new",
      type: "user.created",
    },
  ]);
});

test("onboarding counts as queued only when core says `queued: true`", async () => {
  for (const onboarding of [
    undefined,
    null,
    { queued: false },
    { queued: "true" },
  ]) {
    const { lifecycle } = facade({
      createUser: async () => ({ onboarding, user: { id: "new" } }),
    });
    expect((await lifecycle.issue(issueInput)).onboardingQueued).toBe(false);
  }
});

test("an issue that returns no user id fails and audits nothing", async () => {
  for (const returned of [null, {}, { user: {} }, { user: { id: 7 } }]) {
    const { audited, lifecycle } = facade({ createUser: async () => returned });
    await expect(lifecycle.issue(issueInput)).rejects.toThrow(
      "Better Auth issued no user",
    );
    expect(audited).toEqual([]);
  }
});

test("retiring refuses a privileged account inside the offboard and allows anyone else", async () => {
  const guards: Array<(target: { role: string | null }) => void> = [];
  const { lifecycle } = facade({
    retire: (async (_id, _detail, actorId, authorize) => {
      expect(actorId).toBeNull();
      guards.push(authorize as (target: { role: string | null }) => void);
    }) as IdentityOperationsService["retire"],
  });

  await lifecycle.retire("u-1", "Left per Frappe HR HR-EMP-00001");
  const [guard] = guards;
  expect(() => guard!({ role: "admin" })).toThrow(ForbiddenException);
  expect(() => guard!({ role: "user,super-admin" })).toThrow(
    ForbiddenException,
  );
  expect(() => guard!({ role: "user" })).not.toThrow();
  expect(() => guard!({ role: null })).not.toThrow();
});
