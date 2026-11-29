import { expect, test } from "bun:test";

import { type AuditTrail } from "../../../audit/application/audit.facade";
import { daysBefore, NOW, person } from "../../domain/entities/person.fixture";
import { type AccessReviewRepository } from "../../domain/repositories/access-review.repository";
import { type PersonRepository } from "../../domain/repositories/person.repository";
import { type SessionRepository } from "../../domain/repositories/session.repository";
import { type SubsidiaryRepository } from "../../domain/repositories/subsidiary.repository";
import { AssembleAdminDashboardUseCase } from "./assemble-admin-dashboard.use-case";

test("gives each person only their own attention issues", async () => {
  const people = [
    person({ id: "u1", mustChangePassword: true }),
    person({ createdAt: daysBefore(30), emailVerified: false, id: "u2" }),
    person({ id: "u3" }),
  ];
  const dashboard = await new AssembleAdminDashboardUseCase(
    {
      countLinkedAccounts: async () => 0,
      listAll: async () => people,
    } as unknown as PersonRepository,
    {
      activityAt: async () => [],
      listSignIns: async () => [],
    } as unknown as SessionRepository,
    {
      countSubsidiaries: async () => 1,
      membershipUserIds: async () => new Set(["u1", "u3"]),
    } as unknown as SubsidiaryRepository,
    { listAll: async () => [] } as unknown as AccessReviewRepository,
    { recent: async () => [] } as unknown as AuditTrail,
  ).execute(NOW);

  expect(
    dashboard.people.map(({ attention, userId }) => [userId, attention]),
  ).toEqual([
    ["u1", ["temporary-password"]],
    ["u2", ["unverified-email", "no-subsidiary"]],
    ["u3", []],
  ]);
});
