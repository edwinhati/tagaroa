import { afterEach, expect, spyOn, test } from "bun:test";
import { createHmac } from "node:crypto";

import type { Employee } from "../../domain/employee";
import {
  frappeEmployees,
  toCompany,
  toDepartment,
  toEmployee,
  verifyFrappeSignature,
} from "./frappe";

const joiner: Employee = {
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

test("an employee record is read field by field", () => {
  expect(
    toEmployee({
      company_email: " Ada@Tagaroa.Example ",
      employee_name: "Ada Lovelace",
      name: "HR-EMP-00001",
      personal_email: "ada@home.example",
      relieving_date: null,
      status: "Active",
    }),
  ).toEqual(joiner);
  expect(toEmployee({ name: "HR-EMP-00001" })).toBeUndefined();
  expect(toEmployee("HR-EMP-00001")).toBeUndefined();
});

test("a department is read with its company and parent, the root having neither", () => {
  expect(
    toDepartment({
      company: "Tagaroa Cloud",
      department_name: "Platform",
      name: "Platform - TC",
      parent_department: "Engineering - TC",
    }),
  ).toEqual({
    company: "Tagaroa Cloud",
    displayName: "Platform",
    name: "Platform - TC",
    parent: "Engineering - TC",
  });
  expect(toDepartment({ is_group: 1, name: "All Departments" })).toEqual({
    company: null,
    displayName: "All Departments",
    name: "All Departments",
    parent: null,
  });
  expect(toDepartment({ department_name: "Nameless" })).toBeUndefined();
});

test("departments are listed from the Department doctype with their tree fields", async () => {
  const fetch = spyOn(globalThis, "fetch").mockResolvedValueOnce(
    Response.json({ data: [{ name: "Platform - TC" }] }),
  );

  expect(await frappeEmployees(options).departments()).toHaveLength(1);
  const url = new URL(String(fetch.mock.calls[0]![0]));
  expect(url.pathname).toBe("/api/resource/Department");
  expect(JSON.parse(url.searchParams.get("fields") ?? "[]")).toEqual(
    expect.arrayContaining(["company", "parent_department"]),
  );
});

test("Frappe's signature is checked against the exact body", () => {
  const body = '{"name":"HR-EMP-00001"}';
  const signature = createHmac("sha256", "secret")
    .update(body)
    .digest("base64");

  expect(verifyFrappeSignature("secret", body, signature)).toBe(true);
  expect(verifyFrappeSignature("other", body, signature)).toBe(false);
  expect(
    verifyFrappeSignature("secret", '{"name":"HR-EMP-00002"}', signature),
  ).toBe(false);
  expect(verifyFrappeSignature("secret", body, "")).toBe(false);
});

afterEach(() => {
  (globalThis.fetch as unknown as { mockRestore?: () => void }).mockRestore?.();
});

test("a Pangolin access token goes out as Pangolin's token headers", async () => {
  const fetch = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ data: null }))
    .mockResolvedValueOnce(Response.json({ data: null }));
  const options = { apiKey: "k", apiSecret: "s", url: "https://hr.example" };

  await frappeEmployees({ ...options, accessToken: "abc.def" }).employee("E1");
  await frappeEmployees(options).employee("E1");

  const headers = fetch.mock.calls.map(
    ([, init]) => init?.headers as Record<string, string>,
  );
  expect(headers[0]).toMatchObject({
    "p-access-token": "def",
    "p-access-token-id": "abc",
  });
  expect(headers[1]).not.toHaveProperty("p-access-token");
});

const row = (index: number) => ({
  name: `HR-EMP-${String(index).padStart(5, "0")}`,
  status: "Active",
});
const options = { apiKey: "k", apiSecret: "s", url: "https://hr.example" };

test("the employee list is read page by page until a short page", async () => {
  const fetch = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      Response.json({ data: Array.from({ length: 500 }, (_, i) => row(i)) }),
    )
    .mockResolvedValueOnce(
      // A row without a status is dropped, not fatal to the pass.
      Response.json({ data: [row(500), { name: "HR-EMP-BROKEN" }] }),
    );

  const employees = await frappeEmployees(options).employees();

  expect(employees).toHaveLength(501);
  expect(employees.at(-1)?.name).toBe("HR-EMP-00500");
  const queries = fetch.mock.calls.map(
    ([url]) => new URL(String(url)).searchParams,
  );
  expect(queries.map((query) => query.get("limit_start"))).toEqual([
    "0",
    "500",
  ]);
  for (const query of queries) {
    // Without an explicit page length Frappe answers 20 rows, which the loop
    // would read as the last page; without an order, offsets skip people;
    // without the fields, no row has a status.
    expect(query.get("limit_page_length")).toBe("500");
    expect(query.get("order_by")).toBe("name asc");
    expect(JSON.parse(query.get("fields") ?? "[]")).toEqual(
      expect.arrayContaining(["status", "company", "department"]),
    );
  }
});

test("a list that fills its last page exactly ends on the empty page after it", async () => {
  const fetch = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      Response.json({ data: Array.from({ length: 500 }, (_, i) => row(i)) }),
    )
    .mockResolvedValueOnce(Response.json({ data: [] }));

  expect(await frappeEmployees(options).employees()).toHaveLength(500);
  expect(
    fetch.mock.calls.map(([url]) =>
      new URL(String(url)).searchParams.get("limit_start"),
    ),
  ).toEqual(["0", "500"]);
});

test("a list that comes back missing fails the read rather than see nobody", async () => {
  spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({}));
  const source = frappeEmployees(options);

  await expect(source.employees()).rejects.toThrow("no employee list");
  await expect(source.employees()).rejects.toThrow("no employee list");
});

test("one record is read at its own encoded path with the API token", async () => {
  const fetch = spyOn(globalThis, "fetch").mockResolvedValueOnce(
    Response.json({
      data: { name: "HR-EMP/../1?x", status: "Active" },
    }),
  );

  expect((await frappeEmployees(options).employee("HR-EMP/../1?x"))?.name).toBe(
    "HR-EMP/../1?x",
  );

  const [url, init] = fetch.mock.calls[0]!;
  // The name comes from a webhook body: encoded, it cannot leave the Employee
  // resource or add a query. The trailing slash spares Frappe 16's redirect.
  expect(String(url)).toBe(
    "https://hr.example/api/resource/Employee/HR-EMP%2F..%2F1%3Fx/",
  );
  expect(init?.headers).toMatchObject({ authorization: "token k:s" });
});

test("a missing record is none, and any other refusal fails the read", async () => {
  spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  const source = frappeEmployees(options);

  expect(await source.employee("HR-EMP-00001")).toBeUndefined();
  // A pass that cannot read the list must fail rather than see nobody.
  await expect(source.employees()).rejects.toThrow("Frappe answered 403");
});

test("a company is read by its id, named by company_name when it has one", () => {
  expect(
    toCompany({ company_name: "Tagaroa Cloud Pte Ltd", name: "Tagaroa Cloud" }),
  ).toEqual({ displayName: "Tagaroa Cloud Pte Ltd", name: "Tagaroa Cloud" });
  expect(toCompany({ name: "Tagaroa Cloud" })).toEqual({
    displayName: "Tagaroa Cloud",
    name: "Tagaroa Cloud",
  });
  expect(toCompany({ company_name: "Nameless" })).toBeUndefined();
});

test("companies are listed from the Company doctype", async () => {
  const fetch = spyOn(globalThis, "fetch").mockResolvedValueOnce(
    Response.json({
      data: [{ company_name: "Tagaroa Cloud Pte Ltd", name: "Tagaroa Cloud" }],
    }),
  );
  const source = frappeEmployees({
    apiKey: "key",
    apiSecret: "secret",
    url: "https://hr.example.com",
  });

  expect(await source.companies()).toEqual([
    { displayName: "Tagaroa Cloud Pte Ltd", name: "Tagaroa Cloud" },
  ]);
  const url = new URL(String(fetch.mock.calls[0]![0]));
  expect(url.pathname).toBe("/api/resource/Company");
  expect(JSON.parse(url.searchParams.get("fields")!)).toEqual([
    "name",
    "company_name",
  ]);
});

test("an employee's designation and manager are read, and listed from Frappe", async () => {
  expect(
    toEmployee({
      designation: " Platform Engineer ",
      name: "HR-EMP-00001",
      reports_to: "HR-EMP-00009",
      status: "Active",
    }),
  ).toMatchObject({
    designation: "Platform Engineer",
    reportsTo: "HR-EMP-00009",
  });
  const fetch = spyOn(globalThis, "fetch").mockResolvedValueOnce(
    Response.json({ data: [] }),
  );
  await frappeEmployees({
    apiKey: "key",
    apiSecret: "secret",
    url: "https://hr.example.com",
  }).employees();
  const fields = JSON.parse(
    new URL(String(fetch.mock.calls[0]![0])).searchParams.get("fields")!,
  );
  expect(fields).toEqual(expect.arrayContaining(["designation", "reports_to"]));
});
