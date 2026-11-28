import { expect, test } from "bun:test";

import {
  ConflictException,
  HttpException,
  NotFoundException,
} from "@nestjs/common";
import type { AuthService, UserSession } from "@thallesp/nestjs-better-auth";
import { APIError } from "better-auth/api";

import type { AuditTrail } from "../audit/application/audit.facade";
import type { Auth } from "./auth";
import { AuthManagementController } from "./auth-management.controller";
import type { IdentityOperationsService } from "./identity-operations.service";

const session = { user: { id: "operator" } } as UserSession;

/** `createSubsidiary` against a Better Auth whose `createOrganization` does `create`. */
const createSubsidiary = async (create: () => Promise<unknown>) => {
  const audited: string[] = [];
  const controller = new AuthManagementController(
    { api: { createOrganization: create } } as unknown as AuthService<Auth>,
    {
      record: async ({ type }: { type: string }) => {
        audited.push(type);
      },
    } as unknown as AuditTrail,
    {} as IdentityOperationsService,
  );
  const outcome = await controller
    .createSubsidiary({ name: "Sub", slug: "sub" }, session)
    .catch((error: unknown) => error);
  return { audited, outcome };
};

test("a subsidiary is created and audited", async () => {
  const { audited, outcome } = await createSubsidiary(async () => ({
    id: "org-1",
  }));
  expect(outcome).toEqual({ data: { id: "org-1" } });
  expect(audited).toEqual(["subsidiary.created"]);
});

test("a slug taken by a concurrent create is a conflict, not a 500", async () => {
  const { audited, outcome } = await createSubsidiary(async () => {
    throw new Error("insert failed", { cause: { errno: "23505" } });
  });
  expect(outcome).toBeInstanceOf(ConflictException);
  expect(audited).toEqual([]);
});

test("a slug already taken is the same conflict", async () => {
  const { audited, outcome } = await createSubsidiary(async () => {
    throw new APIError("BAD_REQUEST", {
      code: "ORGANIZATION_ALREADY_EXISTS",
      message: "Organization already exists",
    });
  });
  expect(outcome).toBeInstanceOf(ConflictException);
  expect(audited).toEqual([]);
});

test("another Better Auth refusal keeps its status instead of a 500", async () => {
  const { audited, outcome } = await createSubsidiary(async () => {
    throw new APIError("FORBIDDEN", {
      code: "YOU_HAVE_REACHED_THE_MAXIMUM_NUMBER_OF_ORGANIZATIONS",
      message: "You have reached the maximum number of organizations",
    });
  });
  expect(outcome).toBeInstanceOf(HttpException);
  expect((outcome as HttpException).getStatus()).toBe(403);
  expect(audited).toEqual([]);
});

test("a team in a subsidiary that does not exist is a 404, not a 500", async () => {
  const audited: string[] = [];
  const controller = new AuthManagementController(
    {
      api: {
        createTeam: async () => {
          throw APIError.from("BAD_REQUEST", {
            code: "ORGANIZATION_NOT_FOUND",
            message: "Organization not found",
          });
        },
      },
    } as unknown as AuthService<Auth>,
    {
      record: async ({ type }: { type: string }) => {
        audited.push(type);
      },
    } as unknown as AuditTrail,
    {} as IdentityOperationsService,
  );
  const outcome = await controller
    .createTeam("missing", { name: "Ops" }, session)
    .catch((error: unknown) => error);
  expect(outcome).toBeInstanceOf(NotFoundException);
  expect(audited).toEqual([]);
});

const controllerWith = (api: Record<string, () => Promise<unknown>>) =>
  new AuthManagementController(
    { api } as unknown as AuthService<Auth>,
    { record: async () => {} } as unknown as AuditTrail,
    {} as IdentityOperationsService,
  );

test("another refusal from createTeam keeps its status instead of a 500", async () => {
  const outcome = await controllerWith({
    createTeam: async () => {
      throw APIError.from("BAD_REQUEST", {
        code: "YOU_HAVE_REACHED_THE_MAXIMUM_NUMBER_OF_TEAMS",
        message: "You have reached the maximum number of teams",
      });
    },
  })
    .createTeam("org-1", { name: "Ops" }, session)
    .catch((error: unknown) => error);
  expect(outcome).toBeInstanceOf(HttpException);
  expect((outcome as HttpException).getStatus()).toBe(400);
});

test("a member added to a subsidiary that does not exist is a 404", async () => {
  const outcome = await controllerWith({
    addMember: async () => {
      throw APIError.from("BAD_REQUEST", {
        code: "ORGANIZATION_NOT_FOUND",
        message: "Organization not found",
      });
    },
  })
    .addMember("missing", { userId: "u-1" }, session)
    .catch((error: unknown) => error);
  expect(outcome).toBeInstanceOf(NotFoundException);
});
