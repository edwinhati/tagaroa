import { expect, spyOn, test } from "bun:test";

import { Logger } from "@nestjs/common";

import type { OrgStructure } from "../../../auth/org-structure.facade";
import type { Department } from "../../domain/employee";
import type { EmployeeLinkRepository } from "../../domain/repositories/employee-link.repository";
import type { EmployeeSource } from "../../domain/repositories/employee-source.port";
import { SyncDepartmentsUseCase } from "./sync-departments.use-case";

const department = (
  name: string,
  parent: string | null,
  company: string | null = "Tagaroa Cloud",
): Department => ({ company, displayName: name, name, parent });

/** Units held in memory: id → name, subsidiary and parent. */
const world = (departments: Department[], linked: [string, string][] = []) => {
  const units = new Map<
    string,
    { name: string; organizationId: string; parentId: string | null }
  >();
  const links = new Map(linked);
  for (const [, id] of linked)
    units.set(id, { name: id, organizationId: "org-cloud", parentId: null });
  const org: OrgStructure = {
    place: async () => {},
    async saveUnit({ id, name, organizationId, parentId }) {
      if (parentId === "unit-refused") throw new Error("would close a loop");
      const key = id ?? `unit-${units.size + 1}`;
      units.set(key, { name, organizationId, parentId });
      return key;
    },
  };
  const repository = {
    linkUnit: async (name: string, id: string) => void links.set(name, id),
    subsidiaries: async () => new Map([["Tagaroa Cloud", "org-cloud"]]),
    unitFor: async (name: string, organizationId: string) => {
      const id = links.get(name);
      return id && units.get(id)?.organizationId === organizationId ? id : null;
    },
  } as unknown as EmployeeLinkRepository;
  const source = {
    departments: async () => departments,
  } as unknown as EmployeeSource;
  return {
    links,
    org,
    sync: new SyncDepartmentsUseCase(source, repository, org),
    units,
  };
};

const unitOf = ({ links, units }: ReturnType<typeof world>, name: string) =>
  units.get(links.get(name)!);

test("the tree is copied whatever order Frappe lists it in", async () => {
  const synced = world([
    department("Platform", "Engineering"),
    department("Engineering", "All Departments"),
    department("All Departments", null, null),
  ]);

  await synced.sync.execute();

  expect(unitOf(synced, "Engineering")).toEqual({
    name: "Engineering",
    organizationId: "org-cloud",
    parentId: null,
  });
  expect(unitOf(synced, "Platform")?.parentId).toBe(
    synced.links.get("Engineering"),
  );
  // Frappe's root has no company, so it is no unit.
  expect(synced.links.has("All Departments")).toBe(false);
});

test("a department matched to an existing team updates that team, not a new one", async () => {
  const synced = world([department("Sales", null)], [["Sales", "team-old"]]);

  await synced.sync.execute();

  expect(synced.units.size).toBe(1);
  expect(synced.units.get("team-old")?.name).toBe("Sales");
});

test("a company now synced into another subsidiary gets its units there", async () => {
  const synced = world([department("Sales", null)], [["Sales", "team-old"]]);
  synced.units.get("team-old")!.organizationId = "org-before";

  await synced.sync.execute();

  expect(synced.links.get("Sales")).not.toBe("team-old");
  expect(unitOf(synced, "Sales")).toEqual({
    name: "Sales",
    organizationId: "org-cloud",
    parentId: null,
  });
  // The old subsidiary's unit, and its members, stay as they were.
  expect(synced.units.get("team-old")?.organizationId).toBe("org-before");
});

test("a company that is not synced makes no units", async () => {
  const synced = world([department("Ops", null, "Elsewhere Ltd")]);

  await synced.sync.execute();

  expect(synced.units.size).toBe(0);
});

test("with no company linked, Frappe's departments are not read", async () => {
  // A failed read here would mark every pass as failed, even though nothing is
  // linked yet, so no department could matter.
  const departments = async (): Promise<Department[]> => {
    throw new Error("Frappe answered 503");
  };
  const sync = new SyncDepartmentsUseCase(
    { departments } as unknown as EmployeeSource,
    {
      subsidiaries: async () => new Map(),
    } as unknown as EmployeeLinkRepository,
    world([]).org,
  );

  await expect(sync.execute()).resolves.toBeUndefined();
});

test("a refused parent is logged and the rest still sync", async () => {
  const synced = world(
    [
      department("Refused", null),
      department("Loop", "Refused"),
      department("Fine", null),
    ],
    [["Refused", "unit-refused"]],
  );
  const warn = spyOn(Logger.prototype, "warn").mockImplementation(() => {});

  try {
    await synced.sync.execute();
    expect(warn).toHaveBeenCalledWith("Loop: would close a loop");
    expect(unitOf(synced, "Fine")).toBeDefined();
  } finally {
    warn.mockRestore();
  }
});

test("parents are saved before children, so a branch turned upside down is copied in one pass", async () => {
  const synced = world([
    department("Bottom", "Middle"),
    department("Middle", "Top"),
    department("Top", null),
  ]);
  const order: string[] = [];
  const saveUnit = synced.org.saveUnit;
  synced.org.saveUnit = async (unit) => {
    if (unit.id) order.push(unit.name);
    return saveUnit(unit);
  };

  await synced.sync.execute();

  expect(order).toEqual(["Top", "Middle", "Bottom"]);
});

test("a unit stays where it is while its parent's unit cannot be read", async () => {
  const synced = world(
    [department("Child", "Parent"), department("Parent", null)],
    [["Child", "unit-child"]],
  );
  synced.units.get("unit-child")!.parentId = "unit-parent";
  const saveUnit = synced.org.saveUnit;
  synced.org.saveUnit = async (unit) => {
    if (unit.name === "Parent") throw new Error("database away");
    return saveUnit(unit);
  };
  const warn = spyOn(Logger.prototype, "warn").mockImplementation(() => {});

  try {
    await synced.sync.execute();
    expect(synced.units.get("unit-child")?.parentId).toBe("unit-parent");
  } finally {
    warn.mockRestore();
  }
});

test("a loop in Frappe's tree ends the pass instead of recursing forever", async () => {
  // Each names the other as its parent; `save` must stop at one it has already seen.
  const synced = world([
    department("North", "South"),
    department("South", "North"),
  ]);

  await synced.sync.execute();

  expect(synced.units.size).toBe(2);
  expect(unitOf(synced, "North")).toBeDefined();
  expect(unitOf(synced, "South")).toBeDefined();
});
