import { expect, spyOn, test } from "bun:test";

import type {
  AccountLifecycle,
  AccountState,
} from "../../../auth/account-lifecycle.facade";
import type {
  OrgStructure,
  Placement,
} from "../../../auth/org-structure.facade";
import type {
  PositionSource,
  SourcedPosition,
} from "../../../directory/application/position-source.facade";
import type { Employee } from "../../domain/employee";
import type { EmployeeLinkRepository } from "../../domain/repositories/employee-link.repository";
import type { EmployeeSource } from "../../domain/repositories/employee-source.port";
import { SyncEmployeeUseCase } from "./sync-employee.use-case";

const today = "2026-10-26";
const ada: Employee = {
  companyEmail: "ada@tagaroa.example",
  displayName: "Ada Lovelace",
  name: "HR-EMP-00001",
  personalEmail: "ada@home.example",
  company: null,
  department: null,
  designation: null,
  reportsTo: null,
  relievingDate: null,
  status: "Active",
};

/** Accounts and links held in memory, recording what was done to them. */
const world = (records: Employee[] = [ada]) => {
  const accounts = new Map<string, AccountState & { email: string }>();
  const links = new Map<string, string>();
  const issued: string[] = [];
  const retired: string[] = [];

  const lifecycle: AccountLifecycle = {
    byEmail: async (email) =>
      [...accounts.values()].find((account) => account.email === email) ?? null,
    byId: async (id) => accounts.get(id) ?? null,
    async issue({ email }) {
      if ([...accounts.values()].some((account) => account.email === email))
        throw new Error("taken");
      const id = `user-${accounts.size + 1}`;
      accounts.set(id, { banned: false, email, id, privileged: false });
      issued.push(email);
      return { id, onboardingQueued: true };
    },
    async retire(id) {
      accounts.get(id)!.banned = true;
      retired.push(id);
    },
  };
  const placements = new Map<string, Placement>();
  const moves: { userId: string; to: Placement; from: Placement | null }[] = [];
  const linkRepository: EmployeeLinkRepository = {
    accountFor: async (employee) => links.get(employee) ?? null,
    employeeFor: async (accountId) =>
      [...links].find(([, id]) => id === accountId)?.[0] ?? null,
    link: async (employee, accountId) => void links.set(employee, accountId),
    linkCompany: async () => {},
    linkUnit: async () => {},
    organizationExists: async () => true,
    placement: async (employee) => placements.get(employee) ?? null,
    setPlacement: async (employee, placement) => {
      if (placement) placements.set(employee, placement);
      else placements.delete(employee);
    },
    recordPass: async () => {},
    status: async () => ({ failedAt: null, failure: null, succeededAt: null }),
    subsidiaries: async () => new Map([["Tagaroa Cloud", "org-cloud"]]),
    unitFor: async (department, organizationId) =>
      organizationId === "org-cloud"
        ? ({ "Platform - TC": "unit-platform", "Sales - TC": "unit-sales" }[
            department
          ] ?? null)
        : null,
  };
  const org: OrgStructure = {
    place: async (userId, to, from) => void moves.push({ from, to, userId }),
    saveUnit: async () => "unit",
  };
  const source: EmployeeSource = {
    companies: async () => [],
    departments: async () => [],
    employee: async (name) => records.find((record) => record.name === name),
    employees: async () => records,
  };

  const positions: SourcedPosition[] = [];
  const held = (position: SourcedPosition) =>
    positions
      .filter(
        (one) =>
          one.userId === position.userId &&
          one.organizationId === position.organizationId,
      )
      .at(-1);
  const positionSource: PositionSource = {
    differs: async (position) =>
      held(position)?.title !== position.title ||
      held(position)?.managerUserId !== position.managerUserId,
    set: async (position) => {
      positions.push(position);
      return true;
    },
  };
  const pass = new SyncEmployeeUseCase(
    source,
    linkRepository,
    lifecycle,
    org,
    positionSource,
  );
  /** What HR says about one employee from now on. */
  const record = (employee: Employee) => {
    records = [
      ...records.filter(({ name }) => name !== employee.name),
      employee,
    ];
  };

  return {
    accounts,
    issued,
    links,
    lifecycle,
    linkRepository,
    moves,
    /** The use case alone: what it is handed may be older than the record. */
    pass,
    placements,
    positions,
    record,
    source,
    retired,
    /** HR says this, and it is synced at once. */
    sync: {
      execute: (employee: Employee | string, day: string) => {
        if (typeof employee !== "string") record(employee);
        return pass.execute(employee, day);
      },
    },
  };
};

test("a joiner is issued an account and linked to it", async () => {
  const { issued, links, sync } = world();

  expect(await sync.execute(ada, today)).toEqual({ kind: "issue" });
  expect(issued).toEqual(["ada@tagaroa.example"]);
  expect(links.get(ada.name)).toBe("user-1");
});

test("an account issued by hand before HR is adopted, not issued twice", async () => {
  const { accounts, issued, links, sync } = world();
  accounts.set("manual", {
    banned: false,
    email: "ada@tagaroa.example",
    id: "manual",
    privileged: false,
  });

  expect((await sync.execute(ada, today)).kind).toBe("none");
  expect(issued).toEqual([]);
  expect(links.get(ada.name)).toBe("manual");
});

test("a leaver is found through the link after their company email changed", async () => {
  const { retired, sync } = world();
  await sync.execute(ada, today);

  const renamed: Employee = {
    ...ada,
    companyEmail: "ada.lovelace@tagaroa.example",
    relievingDate: today,
    status: "Left",
  };
  expect(await sync.execute(renamed, today)).toEqual({ kind: "offboard" });
  expect(retired).toEqual(["user-1"]);
});

test("an address held by another record's account is reported, not taken", async () => {
  const { issued, retired, sync } = world();
  await sync.execute(ada, today);

  const other: Employee = {
    ...ada,
    name: "HR-EMP-00002",
    relievingDate: today,
    status: "Left",
  };
  expect((await sync.execute(other, today)).kind).toBe("none");
  expect(retired).toEqual([]);
  expect(issued).toHaveLength(1);
});

test("a leaver whose company email is an administrator's is neither adopted nor retired", async () => {
  const leaver: Employee = { ...ada, relievingDate: today, status: "Left" };
  const { accounts, links, retired, sync } = world([leaver]);
  accounts.set("admin", {
    banned: false,
    email: "ada@tagaroa.example",
    id: "admin",
    privileged: true,
  });

  const action = await sync.execute(leaver, today);
  expect(action).toMatchObject({ kind: "none", reason: expect.any(String) });
  expect(links.size).toBe(0);
  expect(retired).toEqual([]);

  accounts.get("admin")!.privileged = false;
  expect(await sync.execute(leaver, today)).toEqual({ kind: "offboard" });
  expect(retired).toEqual(["admin"]);
});

test("a linked account promoted since is not retired when its record leaves", async () => {
  const { accounts, retired, sync } = world();
  await sync.execute(ada, today);
  accounts.get("user-1")!.privileged = true;

  const left: Employee = { ...ada, relievingDate: today, status: "Left" };
  expect((await sync.execute(left, today)).kind).toBe("none");
  expect(retired).toEqual([]);
});

test("a webhook and a pass naming one joiner at once issue one account", async () => {
  const { issued, sync } = world();

  const outcomes = await Promise.all([
    sync.execute(ada.name, today),
    sync.execute(ada, today),
  ]);
  expect(outcomes.map((outcome) => outcome.kind)).toEqual(["issue", "none"]);
  expect(issued).toHaveLength(1);
});

test("a name the source does not know changes nothing", async () => {
  const { issued, sync } = world();
  expect(await sync.execute("HR-EMP-99999", today)).toEqual({ kind: "none" });
  expect(issued).toEqual([]);
});

test("a linked account takes precedence over the current email holder", async () => {
  const { accounts, links, lifecycle, retired, sync } = world();
  accounts.set("linked", {
    banned: false,
    email: "old@tagaroa.example",
    id: "linked",
    privileged: false,
  });
  accounts.set("holder", {
    banned: false,
    email: ada.companyEmail!,
    id: "holder",
    privileged: false,
  });
  links.set(ada.name, "linked");
  const lookup = spyOn(lifecycle, "byEmail");
  await sync.execute({ ...ada, status: "Left", relievingDate: today }, today);
  expect(retired).toEqual(["linked"]);
  expect(lookup).not.toHaveBeenCalled();
});

test("a matching reverse link uses the account without relinking it", async () => {
  const { accounts, linkRepository, sync, issued } = world();
  accounts.set("manual", {
    banned: false,
    email: ada.companyEmail!,
    id: "manual",
    privileged: false,
  });
  spyOn(linkRepository, "employeeFor").mockResolvedValue(ada.name);
  const link = spyOn(linkRepository, "link");
  expect(await sync.execute(ada, today)).toEqual({ kind: "none" });
  expect(link).not.toHaveBeenCalled();
  expect(issued).toEqual([]);
});

test("an active employee never restores a suspended linked account", async () => {
  const { accounts, links, issued, retired, sync } = world();
  accounts.set("suspended", {
    banned: true,
    email: ada.companyEmail!,
    id: "suspended",
    privileged: false,
  });
  links.set(ada.name, "suspended");
  expect(await sync.execute(ada, today)).toEqual({
    kind: "none",
    reason: "Active in HR but suspended here",
  });
  expect(accounts.get("suspended")!.banned).toBe(true);
  expect(issued).toEqual([]);
  expect(retired).toEqual([]);
});

test("missing addresses do not issue an account or look up an absent company email", async () => {
  const { lifecycle, issued, links, sync } = world();
  const lookup = spyOn(lifecycle, "byEmail");
  expect((await sync.execute({ ...ada, companyEmail: null }, today)).kind).toBe(
    "none",
  );
  expect(lookup).not.toHaveBeenCalled();
  expect(
    (await sync.execute({ ...ada, personalEmail: null }, today)).kind,
  ).toBe("none");
  expect(issued).toEqual([]);
  expect(links.size).toBe(0);
});

test("a webhook re-reads the employee and propagates source failure without wedging the queue", async () => {
  const { source, issued, sync } = world();
  const read = spyOn(source, "employee").mockRejectedValueOnce(
    new Error("source unavailable"),
  );
  await expect(sync.execute(ada.name, today)).rejects.toThrow(
    "source unavailable",
  );
  expect(issued).toEqual([]);
  expect(await sync.execute(ada.name, today)).toEqual({ kind: "issue" });
  expect(read).toHaveBeenCalledWith(ada.name);
  expect(issued).toHaveLength(1);
});

test("a failed link after issuance is recovered by adopting the existing account", async () => {
  const { linkRepository, issued, links, sync } = world();
  spyOn(linkRepository, "link").mockRejectedValueOnce(new Error("link failed"));
  await expect(sync.execute(ada, today)).rejects.toThrow("link failed");
  expect(links.size).toBe(0);
  expect((await sync.execute(ada, today)).kind).toBe("none");
  expect(issued).toHaveLength(1);
  expect(links.get(ada.name)).toBe("user-1");
});

test("retirement includes the HR record and relieving date and runs only once", async () => {
  const { lifecycle, sync } = world();
  await sync.execute(ada, today);
  const retire = spyOn(lifecycle, "retire");
  const leaver = { ...ada, status: "Left", relievingDate: today };
  await sync.execute(leaver, today);
  await sync.execute(leaver, today);
  expect(retire).toHaveBeenCalledTimes(1);
  expect(retire).toHaveBeenCalledWith(
    "user-1",
    `Left per Frappe HR ${ada.name}, relieved ${today}`,
  );
});

test("issuance forwards onboarding details and links even when onboarding was not queued", async () => {
  const { lifecycle, links, sync } = world();
  const issue = spyOn(lifecycle, "issue").mockResolvedValue({
    id: "new-user",
    onboardingQueued: false,
  });
  expect(await sync.execute({ ...ada, displayName: null }, today)).toEqual({
    kind: "issue",
  });
  expect(issue).toHaveBeenCalledWith({
    email: ada.companyEmail!,
    name: ada.companyEmail!,
    personalEmail: ada.personalEmail!,
    source: `Frappe HR ${ada.name}`,
  });
  expect(links.get(ada.name)).toBe("new-user");
});

const placed: Employee = {
  ...ada,
  company: "Tagaroa Cloud",
  department: "Platform - TC",
};

test("a joiner is placed in their company's subsidiary and department's unit", async () => {
  const { moves, placements, sync } = world();

  await sync.execute(placed, today);

  expect(moves).toEqual([
    {
      from: null,
      to: { organizationId: "org-cloud", teamId: "unit-platform" },
      userId: "user-1",
    },
  ]);
  expect(placements.get(ada.name)?.teamId).toBe("unit-platform");
});

test("a transfer moves the person from where HR last placed them", async () => {
  const { moves, sync } = world();
  await sync.execute(placed, today);

  await sync.execute({ ...placed, department: "Sales - TC" }, today);

  expect(moves.at(-1)).toEqual({
    from: { organizationId: "org-cloud", teamId: "unit-platform" },
    to: { organizationId: "org-cloud", teamId: "unit-sales" },
    userId: "user-1",
  });
});

test("someone HR takes out of a department stays in the subsidiary, in no unit", async () => {
  const { moves, sync } = world();
  await sync.execute(placed, today);

  await sync.execute({ ...placed, department: null }, today);

  expect(moves.at(-1)).toEqual({
    from: { organizationId: "org-cloud", teamId: "unit-platform" },
    to: { organizationId: "org-cloud", teamId: null },
    userId: "user-1",
  });
});

test("an unchanged placement is not applied again", async () => {
  const { moves, sync } = world();
  await sync.execute(placed, today);
  await sync.execute(placed, today);

  expect(moves).toHaveLength(1);
});

test("a company that is not synced places the person nowhere", async () => {
  const { moves, sync } = world();

  await sync.execute({ ...placed, company: "Elsewhere Ltd" }, today);

  expect(moves).toEqual([]);
});

test("a suspended or privileged account is never placed", async () => {
  const { accounts, links, moves, sync } = world();
  accounts.set("held", {
    banned: true,
    email: "ada@tagaroa.example",
    id: "held",
    privileged: false,
  });
  links.set(ada.name, "held");
  await sync.execute(placed, today);
  accounts.set("held", {
    ...accounts.get("held")!,
    banned: false,
    privileged: true,
  });
  await sync.execute(placed, today);

  expect(moves).toEqual([]);
});

test("a rehire is placed again, because leaving dropped their memberships", async () => {
  const { accounts, moves, sync } = world();
  await sync.execute(placed, today);
  const account = accounts.get("user-1")!;
  await sync.execute({ ...placed, status: "Left" }, today);
  accounts.set("user-1", { ...account, banned: false });

  await sync.execute(placed, today);

  expect(moves).toHaveLength(2);
  expect(moves.at(-1)?.from).toBeNull();
});

test("a leaver corrected in HR since the pass listed them is not offboarded", async () => {
  const { pass, record, retired, sync } = world();
  await sync.execute(ada, today);
  const listed: Employee = { ...ada, relievingDate: today, status: "Left" };
  record(ada);

  expect(await pass.execute(listed, today)).toEqual({ kind: "none" });
  expect(retired).toEqual([]);
});

test("a joiner who has left since the pass listed them is issued no account", async () => {
  const { issued, pass, record } = world();
  record({ ...ada, relievingDate: today, status: "Left" });

  expect(await pass.execute(ada, today)).toEqual({ kind: "none" });
  expect(issued).toEqual([]);
});

test("a transfer a webhook applied is not undone by the older list", async () => {
  const { moves, pass, placements, record, sync } = world();
  await sync.execute(placed, today);
  record({ ...placed, department: "Sales - TC" });
  await pass.execute(ada.name, today);

  await pass.execute(placed, today);

  expect(moves).toHaveLength(2);
  expect(placements.get(ada.name)?.teamId).toBe("unit-sales");
});

test("an address corrected since the pass listed it adopts nobody else's account", async () => {
  const { accounts, links, pass, record } = world();
  accounts.set("other", {
    banned: false,
    email: "typo@tagaroa.example",
    id: "other",
    privileged: false,
  });
  record(ada);

  await pass.execute({ ...ada, companyEmail: "typo@tagaroa.example" }, today);

  expect([...links.values()]).not.toContain("other");
});

test("a record that changes nothing is not read a second time", async () => {
  const { pass, source, sync } = world();
  await sync.execute(placed, today);
  const read = spyOn(source, "employee");

  await pass.execute(placed, today);

  expect(read).not.toHaveBeenCalled();
});

test("a placed employee's designation and manager become their position in the subsidiary", async () => {
  const { links, positions, sync } = world();
  links.set("HR-EMP-00009", "user-boss");

  await sync.execute(
    { ...placed, designation: "Platform Engineer", reportsTo: "HR-EMP-00009" },
    today,
  );

  expect(positions.at(-1)).toEqual({
    managerUserId: "user-boss",
    organizationId: "org-cloud",
    source: "Frappe HR HR-EMP-00001",
    title: "Platform Engineer",
    userId: "user-1",
  });
});

test("a title a webhook applied is not undone by the older list", async () => {
  const { pass, positions, record, sync } = world();
  const engineer = { ...placed, designation: "Platform Engineer" };
  await sync.execute(engineer, today);
  record({ ...engineer, designation: "Staff Engineer" });
  await pass.execute(ada.name, today);

  await pass.execute(engineer, today);

  expect(positions.at(-1)?.title).toBe("Staff Engineer");
});

test("a manager with no account yet is left out of the position", async () => {
  const { positions, sync } = world();

  await sync.execute(
    { ...placed, designation: "Platform Engineer", reportsTo: "HR-EMP-00009" },
    today,
  );

  expect(positions.at(-1)?.managerUserId).toBeNull();
});

test("no designation, or a company that is not synced, sets no position", async () => {
  const { positions, sync } = world();

  await sync.execute(placed, today);
  await sync.execute(
    { ...placed, company: "Elsewhere Ltd", designation: "Platform Engineer" },
    today,
  );

  expect(positions).toEqual([]);
});

test("a suspended account is given no position", async () => {
  const { accounts, links, positions, sync } = world();
  accounts.set("held", {
    banned: true,
    email: "ada@tagaroa.example",
    id: "held",
    privileged: false,
  });
  links.set(ada.name, "held");

  await sync.execute({ ...placed, designation: "Platform Engineer" }, today);

  expect(positions).toEqual([]);
});
