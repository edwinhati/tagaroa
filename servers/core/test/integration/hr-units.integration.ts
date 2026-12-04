import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";

import type { INestApplication } from "@nestjs/common";
import { and, eq, like } from "drizzle-orm";

import { authAuditEvent } from "../../src/modules/audit/infrastructure/persistence/drizzle/schema";
import {
  member,
  organization,
  team,
  teamMember,
  user,
} from "../../src/modules/auth/infrastructure/persistence/drizzle/schema";
import { ReconcileEmployeesUseCase } from "../../src/modules/hr/application/use-cases/reconcile-employees.use-case";
import {
  companySubsidiary,
  departmentUnit,
  employeeAccount,
} from "../../src/modules/hr/infrastructure/persistence/drizzle/schema";
import { HrReconciler } from "../../src/modules/hr/infrastructure/scheduling/hr.reconciler";
import {
  DATABASE,
  type Database,
} from "../../src/platform/database/database.module";
import { prepareTestDatabase, testEnv } from "../database";

setDefaultTimeout(60_000);

/**
 * ADR 0005 end to end: Frappe's Department tree becomes units of the mapped
 * subsidiary, and an employee's company and department place them, through the
 * real Better Auth adapter. A transfer leaves only where HR put them.
 */
const run = crypto.randomUUID().slice(0, 8);
const company = `Tagaroa Units ${run}`;
const org = `org-units-${run}`;
const dept = (name: string) => `${name} - ${run}`;
const employee = {
  company,
  company_email: `units-${run}@tagaroa.example`,
  department: dept("Platform"),
  employee_name: "Katherine Johnson",
  name: `HR-EMP-U-${run}`,
  personal_email: `katherine-${run}@home.example`,
  relieving_date: null,
  status: "Active",
};
const departments = [
  {
    company,
    department_name: "Platform",
    name: dept("Platform"),
    parent_department: dept("Engineering"),
  },
  {
    company,
    department_name: "Engineering",
    name: dept("Engineering"),
    parent_department: "All Departments",
  },
  {
    company,
    department_name: "Sales",
    name: dept("Sales"),
    parent_department: "All Departments",
  },
  { department_name: "All Departments", name: "All Departments" },
];
let listed = false;

const frappe = Bun.serve({
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/api/resource/Employee")
      return Response.json({ data: listed ? [employee] : [] });
    if (path === `/api/resource/Employee/${employee.name}/`)
      return Response.json({ data: employee });
    if (path === "/api/resource/Department")
      return Response.json({ data: departments });
    return new Response(null, { status: 404 });
  },
});

let app: INestApplication;
let db: Database;

beforeAll(async () => {
  await prepareTestDatabase();
  Object.assign(process.env, testEnv, {
    FRAPPE_API_KEY: "key",
    FRAPPE_API_SECRET: "secret",
    FRAPPE_URL: frappe.url.origin,
    FRAPPE_WEBHOOK_SECRET: "frappe-webhook-secret-at-least-32-chars",
  });
  const { createApplication } = await import("../../src/application");
  app = await createApplication();
  await app.init();
  db = app.get<Database>(DATABASE);
  await app.get(HrReconciler).idle();
  await db
    .insert(organization)
    .values({ createdAt: new Date(), id: org, name: company, slug: org });
  await db.insert(companySubsidiary).values({ company, organizationId: org });
  listed = true;
});

afterAll(async () => {
  await db?.delete(user).where(eq(user.email, employee.company_email));
  await db?.delete(organization).where(eq(organization.id, org));
  await app?.close();
  await frappe.stop();
});

const reconcile = () => app.get(ReconcileEmployeesUseCase).execute();
const unit = async (department: string) =>
  (
    await db
      .select({ id: team.id, kind: team.kind, parent: team.parentTeamId })
      .from(departmentUnit)
      .innerJoin(team, eq(team.id, departmentUnit.teamId))
      .where(eq(departmentUnit.department, department))
  )[0];
const unitsOf = async (userId: string) =>
  (
    await db
      .select({ teamId: teamMember.teamId })
      .from(teamMember)
      .where(eq(teamMember.userId, userId))
  ).map((row) => row.teamId);
const userId = async () =>
  (
    await db.select().from(user).where(eq(user.email, employee.company_email))
  )[0]!.id;

test("the department tree becomes units under the mapped subsidiary", async () => {
  await reconcile();

  const engineering = await unit(dept("Engineering"));
  const platform = await unit(dept("Platform"));
  expect(engineering).toMatchObject({ kind: "department", parent: null });
  expect(platform?.parent).toBe(engineering!.id);
  expect(await unit("All Departments")).toBeUndefined();
});

test("a joiner is placed in the subsidiary and their department's unit", async () => {
  const id = await userId();
  const membership = await db
    .select()
    .from(member)
    .where(and(eq(member.userId, id), eq(member.organizationId, org)));
  expect(membership).toHaveLength(1);
  expect(await unitsOf(id)).toEqual([(await unit(dept("Platform")))!.id]);
});

test("a transfer leaves the old unit and keeps a unit added by hand", async () => {
  const id = await userId();
  const engineering = (await unit(dept("Engineering")))!.id;
  await db
    .insert(teamMember)
    .values({ id: `tm-${run}`, teamId: engineering, userId: id });

  employee.department = dept("Sales");
  await reconcile();

  const sales = (await unit(dept("Sales")))!.id;
  expect((await unitsOf(id)).sort()).toEqual([engineering, sales].sort());
  const [link] = await db
    .select()
    .from(employeeAccount)
    .where(eq(employeeAccount.employee, employee.name));
  expect(link).toMatchObject({ organizationId: org, teamId: sales });
});

test("a unit that moves in Frappe is moved and audited once", async () => {
  const sales = (await unit(dept("Sales")))!.id;
  departments.find((each) => each.name === dept("Sales"))!.parent_department =
    dept("Engineering");

  await reconcile();
  await reconcile();

  expect((await unit(dept("Sales")))?.parent).toBe(
    (await unit(dept("Engineering")))!.id,
  );
  const events = await db
    .select({ type: authAuditEvent.type })
    .from(authAuditEvent)
    .where(like(authAuditEvent.detail, `${sales} from %`));
  expect(events.filter(({ type }) => type === "team.updated")).toHaveLength(1);
});

test("a company moved to another subsidiary gets its units there and its people placed in them", async () => {
  const other = `${org}-moved`;
  await db.insert(organization).values({
    createdAt: new Date(),
    id: other,
    name: `${company} moved`,
    slug: other,
  });
  try {
    const before = (await unit(dept("Sales")))!.id;
    await db
      .update(companySubsidiary)
      .set({ organizationId: other })
      .where(eq(companySubsidiary.company, company));

    await reconcile();

    const sales = await db
      .select({ id: team.id, organizationId: team.organizationId })
      .from(departmentUnit)
      .innerJoin(team, eq(team.id, departmentUnit.teamId))
      .where(eq(departmentUnit.department, dept("Sales")));
    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({ organizationId: other });
    expect(sales[0]!.id).not.toBe(before);
    const id = await userId();
    expect(await unitsOf(id)).toEqual([sales[0]!.id]);
    const [link] = await db
      .select()
      .from(employeeAccount)
      .where(eq(employeeAccount.employee, employee.name));
    expect(link).toMatchObject({ organizationId: other, teamId: sales[0]!.id });
  } finally {
    await db.delete(organization).where(eq(organization.id, other));
  }
});
