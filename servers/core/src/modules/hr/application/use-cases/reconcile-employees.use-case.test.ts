import { expect, spyOn, test } from "bun:test";

import { Logger } from "@nestjs/common";

import type { Action, Employee } from "../../domain/employee";
import type { EmployeeLinkRepository } from "../../domain/repositories/employee-link.repository";
import { ReconcileEmployeesUseCase } from "./reconcile-employees.use-case";
import type { SyncDepartmentsUseCase } from "./sync-departments.use-case";
import type { SyncEmployeeUseCase } from "./sync-employee.use-case";

const noDepartments = {
  execute: async () => {},
} as unknown as SyncDepartmentsUseCase;

/** The passes recorded, each one's failure or null. */
const recorder = () => {
  const passes: (string | null)[] = [];
  const links = {
    recordPass: async (failure: string | null) => {
      passes.push(failure);
    },
  } as unknown as EmployeeLinkRepository;
  return { links, passes };
};
const quiet = recorder().links;

const employee = (name: string): Employee => ({
  companyEmail: `${name}@tagaroa.com`,
  displayName: name,
  name,
  personalEmail: `${name}@example.com`,
  company: null,
  department: null,
  designation: null,
  reportsTo: null,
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
      companies: async () => [],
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
    quiet,
  );

  await reconcile.execute();

  expect(synced).toEqual(["joiner", "broken", "leaver"]);
});

test("a source that cannot be read fails the pass instead of syncing nobody", async () => {
  const reconcile = new ReconcileEmployeesUseCase(
    {
      companies: async () => [],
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
    quiet,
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
      companies: async () => [],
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
    quiet,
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
      companies: async () => [],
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
    quiet,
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

const silenced = async (run: () => Promise<void>) => {
  const log = spyOn(Logger.prototype, "log").mockImplementation(() => {});
  const error = spyOn(Logger.prototype, "error").mockImplementation(() => {});
  try {
    await run();
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
};

test("a clean pass is recorded as a success", async () => {
  const { links, passes } = recorder();
  const reconcile = new ReconcileEmployeesUseCase(
    {
      companies: async () => [],
      departments: async () => [],
      employee: async () => undefined,
      employees: async () => [employee("joiner")],
    },
    {
      execute: async () => ({ kind: "issue" }),
    } as unknown as SyncEmployeeUseCase,
    noDepartments,
    links,
  );

  await silenced(() => reconcile.execute());

  expect(passes).toEqual([null]);
});

test("records and departments that failed are recorded as one sentence each", async () => {
  const { links, passes } = recorder();
  const reconcile = new ReconcileEmployeesUseCase(
    {
      companies: async () => [],
      departments: async () => [],
      employee: async () => undefined,
      employees: async () => [employee("joiner"), employee("broken")],
    },
    {
      execute: async (record: Employee) => {
        if (record.name === "broken") throw new Error("duplicate key");
        return { kind: "none" };
      },
    } as unknown as SyncEmployeeUseCase,
    {
      execute: async () => {
        throw new Error("Frappe answered 500");
      },
    } as unknown as SyncDepartmentsUseCase,
    links,
  );

  await silenced(() => reconcile.execute());

  expect(passes).toEqual([
    "Departments could not be synced, so no unit was added or renamed. " +
      "1 of 2 employee records could not be synced; core's log names them.",
  ]);
});

test("a pass that stops records Frappe's reason without its query, and nothing else's", async () => {
  for (const [thrown, recorded] of [
    [
      new Error(
        "Frappe answered 403 for /api/resource/Employee?fields=%5B%22name%22%5D",
      ),
      "Frappe answered 403 for /api/resource/Employee.",
    ],
    [
      new Error('insert into "hr"."employee_account" values (secret@x.com)'),
      "The pass stopped before it finished; core's log has the reason.",
    ],
  ] as const) {
    const { links, passes } = recorder();
    const reconcile = new ReconcileEmployeesUseCase(
      {
        companies: async () => [],
        departments: async () => [],
        employee: async () => undefined,
        employees: async () => {
          throw thrown;
        },
      },
      {
        execute: async () => ({ kind: "none" }),
      } as unknown as SyncEmployeeUseCase,
      noDepartments,
      links,
    );

    await expect(reconcile.execute()).rejects.toThrow(thrown.message);
    expect(passes).toEqual([recorded]);
  }
});

test("a pass that stops logs what kind of error stopped it, never its message", async () => {
  const logged = spyOn(Logger.prototype, "error").mockImplementation(() => {});
  class PostgresError extends Error {
    override name = "PostgresError";
  }
  const reconcile = new ReconcileEmployeesUseCase(
    {
      companies: async () => [],
      departments: async () => [],
      employee: async () => undefined,
      employees: async () => {
        throw new PostgresError("values (secret@x.com)");
      },
    },
    {
      execute: async () => ({ kind: "none" }),
    } as unknown as SyncEmployeeUseCase,
    noDepartments,
    quiet,
  );

  try {
    await expect(reconcile.execute()).rejects.toThrow();
    const lines = logged.mock.calls.map(([line]) => String(line));
    expect(lines).toEqual(["The HR pass stopped: PostgresError"]);
  } finally {
    logged.mockRestore();
  }
});
