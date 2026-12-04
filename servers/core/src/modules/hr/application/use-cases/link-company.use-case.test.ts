import { describe, expect, mock, test } from "bun:test";

import { ConflictException } from "@nestjs/common";

import type { Operator } from "../../../auth/session-policy";
import type { EmployeeLinkRepository } from "../../domain/repositories/employee-link.repository";
import type { EmployeeSource } from "../../domain/repositories/employee-source.port";
import { LinkCompanyUseCase } from "./link-company.use-case";

const operator = (over: Partial<Operator> = {}): Operator => ({
  id: "super",
  impersonatedBy: null,
  role: "super-admin",
  sessionCreatedAt: new Date(),
  sessionId: "s1",
  twoFactorEnabled: true,
  ...over,
});

const setup = ({ exists = true, synced = new Map<string, string>() } = {}) => {
  const linkCompany = mock(async () => {});
  const record = mock(async () => {});
  const now = mock(() => {});
  const useCase = new LinkCompanyUseCase(
    {
      companies: async () => [
        { displayName: "Tagaroa Cloud Pte Ltd", name: "Tagaroa Cloud" },
      ],
    } as unknown as EmployeeSource,
    {
      linkCompany,
      organizationExists: async () => exists,
      subsidiaries: async () => synced,
    } as unknown as EmployeeLinkRepository,
    { record, recent: async () => [] },
    { now },
  );
  return { linkCompany, now, record, useCase };
};
const input = { company: "Tagaroa Cloud", organizationId: "cloud" };

describe("LinkCompanyUseCase", () => {
  test("links the subsidiary, records it by the company's name and starts a pass", async () => {
    const { linkCompany, now, record, useCase } = setup();
    await useCase.execute(input, operator());
    expect(linkCompany).toHaveBeenCalledWith("cloud", "Tagaroa Cloud");
    expect(record).toHaveBeenCalledWith({
      actorId: "super",
      detail: "cloud: Tagaroa Cloud Pte Ltd",
      type: "hr.company.linked",
    });
    expect(now).toHaveBeenCalled();
  });

  test("null stops syncing the subsidiary without asking Frappe", async () => {
    const { linkCompany, record, useCase } = setup();
    await useCase.execute({ ...input, company: null }, operator());
    expect(linkCompany).toHaveBeenCalledWith("cloud", null);
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ detail: "cloud: none" }),
    );
  });

  test("relinking the company the subsidiary already has is allowed", async () => {
    const { linkCompany, useCase } = setup({
      synced: new Map([["Tagaroa Cloud", "cloud"]]),
    });
    await useCase.execute(input, operator());
    expect(linkCompany).toHaveBeenCalled();
  });

  test("refuses a company Frappe does not have", async () => {
    const { linkCompany, useCase } = setup();
    await expect(
      useCase.execute({ ...input, company: "Nope" }, operator()),
    ).rejects.toThrow("Choose a company that exists in Frappe HR.");
    expect(linkCompany).not.toHaveBeenCalled();
  });

  test("refuses a company another subsidiary syncs from", async () => {
    const { linkCompany, useCase } = setup({
      synced: new Map([["Tagaroa Cloud", "other"]]),
    });
    await expect(useCase.execute(input, operator())).rejects.toThrow(
      "That company already syncs into another subsidiary. Unlink it there first.",
    );
    expect(linkCompany).not.toHaveBeenCalled();
  });

  test("a link that loses a race to a concurrent one is a conflict, not a 500", async () => {
    const { linkCompany, now, record, useCase } = setup();
    linkCompany.mockImplementation(async () => {
      throw Object.assign(new Error("duplicate key"), { code: "23505" });
    });
    const refused = useCase.execute(input, operator());
    await expect(refused).rejects.toBeInstanceOf(ConflictException);
    await expect(refused).rejects.toThrow(
      "This subsidiary's or company's link changed at the same time. Reload and try again.",
    );
    expect(record).not.toHaveBeenCalled();
    expect(now).not.toHaveBeenCalled();
  });

  test("refuses a subsidiary that does not exist", async () => {
    const { linkCompany, useCase } = setup({ exists: false });
    await expect(useCase.execute(input, operator())).rejects.toThrow(
      "Subsidiary not found.",
    );
    expect(linkCompany).not.toHaveBeenCalled();
  });

  test("refuses an impersonated or stale session", async () => {
    const { linkCompany, useCase } = setup();
    await expect(
      useCase.execute(input, operator({ impersonatedBy: "other" })),
    ).rejects.toThrow();
    await expect(
      useCase.execute(
        input,
        operator({ sessionCreatedAt: new Date(Date.now() - 24 * 3600_000) }),
      ),
    ).rejects.toThrow(
      "Sign in again before changing which company a subsidiary syncs from.",
    );
    expect(linkCompany).not.toHaveBeenCalled();
  });
});
