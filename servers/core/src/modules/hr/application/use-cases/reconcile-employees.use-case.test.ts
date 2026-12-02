import { expect, spyOn, test } from "bun:test";

import { Logger } from "@nestjs/common";

import type { Action, Employee } from "../../domain/employee";
import { ReconcileEmployeesUseCase } from "./reconcile-employees.use-case";
import type { SyncDepartmentsUseCase } from "./sync-departments.use-case";
import type { SyncEmployeeUseCase } from "./sync-employee.use-case";

const noDepartments = {
  execute: async () => {},
} as unknown as SyncDepartmentsUseCase;

const employee = (name: string): Employee => ({
  companyEmail: `${name}@tagaroa.com`,
  displayName: name,
  name,
  personalEmail: `${name}@example.com`,
  company: null,
  department: null,
  relievingDate: null,
  status: "Active",
});

test("one record that fails to sync is skipped, and the rest still are", async () => {
  const synced: string[] = [];
  const sync = {
    execute: async (record: Employee): Promise<Action> => {
      synced.push(record.name);
      if (record.name === "broken") throw new Error("Frappe answered 500");
      return { kind: record.name === "leaver" ? "offboard" : "issue" };
    },
  } as unknown as SyncEmployeeUseCase;
  const reconcile = new ReconcileEmployeesUseCase(
    {
      departments: async () => [],
      employee: async () => undefined,
      employees: async () => [
        employee("joiner"),
        employee("broken"),
        employee("leaver"),
      ],
    },
    sync,
    noDepartments,
  );

  await reconcile.execute();

  expect(synced).toEqual(["joiner", "broken", "leaver"]);
});

test("a source that cannot be read fails the pass instead of syncing nobody", async () => {
  const reconcile = new ReconcileEmployeesUseCase(
    {
      departments: async () => [],
      employee: async () => undefined,
      employees: async () => {
        throw new Error("Frappe answered 503");
      },
    },
    {
      execute: async () => ({ kind: "none" }),
    } as unknown as SyncEmployeeUseCase,
    noDepartments,
  );

  await expect(reconcile.execute()).rejects.toThrow("Frappe answered 503");
});

test("the pass logs one line counting each outcome, failures included", async () => {
  const outcomes: Record<string, Action | Error> = {
    broken: new Error("Frappe answered 500"),
    joiner: { kind: "issue" },
    leaver: { kind: "offboard" },
    settled: { kind: "none" },
  };
  const reconcile = new ReconcileEmployeesUseCase(
    {
      departments: async () => [],
      employee: async () => undefined,
      employees: async () => Object.keys(outcomes).map(employee),
    },
    {
      execute: async (record: Employee) => {
        const outcome = outcomes[record.name]!;
        if (outcome instanceof Error) throw outcome;
        return outcome;
      },
    } as unknown as SyncEmployeeUseCase,
    noDepartments,
  );
  const log = spyOn(Logger.prototype, "log").mockImplementation(() => {});
  const error = spyOn(Logger.prototype, "error").mockImplementation(() => {});

  try {
    await reconcile.execute();
    expect(error).toHaveBeenCalledWith("Could not sync broken");
    expect(log).toHaveBeenCalledWith(
      "Reconciled 4 employees: 1 issued, 1 offboarded, 1 failed",
    );
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
});

test("departments are synced before employees, and their failure stops no one", async () => {
  const order: string[] = [];
  const reconcile = new ReconcileEmployeesUseCase(
    {
      departments: async () => [],
      employee: async () => undefined,
      employees: async () => [employee("joiner")],
    },
    {
      execute: async () => {
        order.push("employee");
        return { kind: "none" };
      },
    } as unknown as SyncEmployeeUseCase,
    {
      execute: async () => {
        order.push("departments");
        throw new Error("Frappe answered 500");
      },
    } as unknown as SyncDepartmentsUseCase,
  );
  const error = spyOn(Logger.prototype, "error").mockImplementation(() => {});
  const log = spyOn(Logger.prototype, "log").mockImplementation(() => {});

  try {
    await reconcile.execute();
    expect(order).toEqual(["departments", "employee"]);
    expect(error).toHaveBeenCalledWith(
      "Could not sync departments: Error: Frappe answered 500",
    );
  } finally {
    error.mockRestore();
    log.mockRestore();
  }
});
