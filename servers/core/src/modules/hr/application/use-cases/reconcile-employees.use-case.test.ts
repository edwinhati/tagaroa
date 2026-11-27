import { expect, test } from "bun:test";

import type { Action, Employee } from "../../domain/employee";
import { ReconcileEmployeesUseCase } from "./reconcile-employees.use-case";
import type { SyncEmployeeUseCase } from "./sync-employee.use-case";

const employee = (name: string): Employee => ({
  companyEmail: `${name}@tagaroa.com`,
  displayName: name,
  name,
  personalEmail: `${name}@example.com`,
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
      employee: async () => undefined,
      employees: async () => [
        employee("joiner"),
        employee("broken"),
        employee("leaver"),
      ],
    },
    sync,
  );

  await reconcile.execute();

  expect(synced).toEqual(["joiner", "broken", "leaver"]);
});

test("a source that cannot be read fails the pass instead of syncing nobody", async () => {
  const reconcile = new ReconcileEmployeesUseCase(
    {
      employee: async () => undefined,
      employees: async () => {
        throw new Error("Frappe answered 503");
      },
    },
    {
      execute: async () => ({ kind: "none" }),
    } as unknown as SyncEmployeeUseCase,
  );

  await expect(reconcile.execute()).rejects.toThrow("Frappe answered 503");
});
