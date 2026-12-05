import { describe, expect, test } from "bun:test";

import { ServiceUnavailableException } from "@nestjs/common";

import type { LinkCompanyUseCase } from "../application/use-cases/link-company.use-case";
import type { Employee } from "../domain/employee";
import type { EmployeeLinkRepository } from "../domain/repositories/employee-link.repository";
import type { EmployeeSource } from "../domain/repositories/employee-source.port";
import type { HrOptions } from "../infrastructure/config/hr.options";
import { HrController } from "./hr.controller";

const options: HrOptions = {
  apiKey: "key",
  apiSecret: "secret",
  url: "https://hr.example.com",
  webhookSecret: "hook",
};

const record: Employee = {
  company: "Tagaroa Cloud",
  companyEmail: "ana@tagaroa.com",
  department: "Platform - TC",
  designation: null,
  reportsTo: null,
  displayName: "Ana",
  name: "HR-EMP-00001",
  personalEmail: "ana@example.com",
  relievingDate: null,
  status: "Active",
};

const controller = (
  read: () => Promise<Employee | undefined>,
  linked: string | null = "HR-EMP-00001",
  config: HrOptions = options,
) =>
  new HrController(
    {} as LinkCompanyUseCase,
    { employeeFor: async () => linked } as unknown as EmployeeLinkRepository,
    { employee: read } as unknown as EmployeeSource,
    config,
    { now: () => {} },
  );

describe("HrController.person", () => {
  test("a linked record answers its work fields and its desk link, never a personal address", async () => {
    const { data } = await controller(async () => record).person("u1");
    expect(data).toEqual({
      employee: "HR-EMP-00001",
      missing: null,
      record: {
        company: "Tagaroa Cloud",
        department: "Platform - TC",
        displayName: "Ana",
        relievingDate: null,
        status: "Active",
      },
      url: "https://hr.example.com/app/employee/HR-EMP-00001",
    });
    expect(JSON.stringify(data)).not.toContain("ana@");
  });

  test("an account with no HR record answers null without asking Frappe", async () => {
    let asked = false;
    const { data } = await controller(async () => {
      asked = true;
      return record;
    }, null).person("u1");
    expect(data).toBeNull();
    expect(asked).toBe(false);
  });

  test("a Frappe that cannot be read still answers the id and link", async () => {
    const { data } = await controller(async () => {
      throw new Error("Frappe answered 503");
    }).person("u1");
    expect(data).toMatchObject({ missing: "unreadable", record: null });
    expect(data?.url).toBe("https://hr.example.com/app/employee/HR-EMP-00001");
  });

  test("a record Frappe no longer has is told apart from one it could not read", async () => {
    const { data } = await controller(async () => undefined).person("u1");
    expect(data).toMatchObject({ missing: "deleted", record: null });
  });

  test("an id is escaped in the link", async () => {
    const { data } = await controller(async () => undefined, "HR EMP/1").person(
      "u1",
    );
    expect(data?.url).toBe("https://hr.example.com/app/employee/HR%20EMP%2F1");
  });

  test("an unconfigured connection answers 503", async () => {
    await expect(
      controller(async () => record, "HR-EMP-00001", null).person("u1"),
    ).rejects.toThrow("Frappe HR is not configured.");
  });
});

describe("HrController.startPass", () => {
  test("starts a pass and answers at once", () => {
    let started = 0;
    const hr = new HrController(
      {} as LinkCompanyUseCase,
      {} as EmployeeLinkRepository,
      {} as EmployeeSource,
      options,
      { now: () => void (started += 1) },
    );
    expect(hr.startPass()).toEqual({ data: { started: true } });
    expect(started).toBe(1);
  });

  test("an unconfigured connection answers 503 and starts nothing", () => {
    let started = 0;
    const hr = new HrController(
      {} as LinkCompanyUseCase,
      {} as EmployeeLinkRepository,
      {} as EmployeeSource,
      null,
      { now: () => void (started += 1) },
    );
    expect(() => hr.startPass()).toThrow("Frappe HR is not configured.");
    expect(started).toBe(0);
  });
});

describe("HrController's connection routes", () => {
  const status = {
    failedAt: null,
    failure: null,
    succeededAt: new Date("2026-12-01T00:00:00Z"),
  };
  const links = {
    status: async () => status,
    subsidiaries: async () =>
      new Map([
        ["Tagaroa Cloud", "org-1"],
        ["Tagaroa Labs", "org-2"],
      ]),
  } as unknown as EmployeeLinkRepository;
  let asked = 0;
  const hr = (config: HrOptions, linked: unknown[][] = []) =>
    new HrController(
      {
        execute: async (body: unknown, actor: unknown) =>
          void linked.push([body, actor]),
      } as unknown as LinkCompanyUseCase,
      links,
      {
        companies: async () => {
          asked += 1;
          return [{ displayName: "Tagaroa Cloud", name: "Tagaroa Cloud" }];
        },
      } as unknown as EmployeeSource,
      config,
      { now: () => {} },
    );

  test("the status says whether HR is configured beside how the last pass went", async () => {
    expect(await hr(options).status()).toEqual({
      data: { configured: true, ...status },
    });
    expect(await hr(null).status()).toEqual({
      data: { configured: false, ...status },
    });
  });

  test("the links list each company with the subsidiary it syncs into", async () => {
    expect(await hr(options).companyLinks()).toEqual({
      data: [
        { company: "Tagaroa Cloud", organizationId: "org-1" },
        { company: "Tagaroa Labs", organizationId: "org-2" },
      ],
    });
  });

  test("companies are read from Frappe, and an unconfigured connection answers 503 without asking", async () => {
    expect(await hr(options).companies()).toEqual({
      data: [{ displayName: "Tagaroa Cloud", name: "Tagaroa Cloud" }],
    });
    asked = 0;
    await expect(hr(null).companies()).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(asked).toBe(0);
  });

  const session = {
    session: { createdAt: new Date(), id: "s1" },
    user: { id: "u1", role: "super-admin", twoFactorEnabled: true },
  } as unknown as Parameters<HrController["replace"]>[1];
  const body = { company: "Tagaroa Cloud", organizationId: "org-1" };

  test("a link is made as the signed-in operator and answers what was set", async () => {
    const linked: unknown[][] = [];
    expect(await hr(options, linked).replace(body, session)).toEqual({
      data: body,
    });
    expect(linked).toEqual([
      [body, expect.objectContaining({ id: "u1", sessionId: "s1" })],
    ]);
  });

  test("an unconfigured connection refuses a link with 503 and links nothing", async () => {
    const linked: unknown[][] = [];
    await expect(hr(null, linked).replace(body, session)).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(linked).toEqual([]);
  });
});
