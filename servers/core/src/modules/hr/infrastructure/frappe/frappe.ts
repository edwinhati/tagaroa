import { asObject } from "@repo/contracts";

import { hmacMatches } from "../../../../platform/http/signed-webhook";
import type { Company, Department, Employee } from "../../domain/employee";
import type { EmployeeSource } from "../../domain/repositories/employee-source.port";

export interface FrappeOptions {
  url: string;
  apiKey: string;
  apiSecret: string;
  /**
   * A Pangolin access token, `<id>.<token>`, for a Frappe site behind Pangolin.
   * Sent as Pangolin's default token headers on every request.
   */
  accessToken?: string;
}

const pangolinHeaders = (token?: string): Record<string, string> => {
  if (!token) return {};
  const dot = token.indexOf(".");
  return {
    "p-access-token": token.slice(dot + 1),
    "p-access-token-id": token.slice(0, dot),
  };
};

/**
 * Frappe signs the body as base64 HMAC-SHA256 with the webhook secret. There is
 * no timestamp, so a request can be replayed; that is harmless here because a
 * webhook only names an employee, and the record itself is re-read from Frappe.
 */
export const verifyFrappeSignature = (
  secret: string,
  payload: string,
  signature: string,
): boolean => {
  return hmacMatches({
    algorithm: "sha256",
    encoding: "base64",
    key: secret,
    payload,
    signature,
  });
};

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : null;

/** Anything Frappe sends is read field by field, never trusted whole. */
export const toEmployee = (value: unknown): Employee | undefined => {
  const record = asObject(value);
  const name = text(record?.name);
  const status = text(record?.status);
  if (!record || !name || !status) return undefined;
  return {
    companyEmail: text(record.company_email)?.toLowerCase() ?? null,
    displayName: text(record.employee_name),
    name,
    personalEmail: text(record.personal_email),
    relievingDate: text(record.relieving_date),
    status,
    company: text(record.company),
    department: text(record.department),
    designation: text(record.designation),
    reportsTo: text(record.reports_to),
  };
};

export const toDepartment = (value: unknown): Department | undefined => {
  const record = asObject(value);
  const name = text(record?.name);
  if (!record || !name) return undefined;
  return {
    company: text(record.company),
    displayName: text(record.department_name) ?? name,
    name,
    parent: text(record.parent_department),
  };
};

export const toCompany = (value: unknown): Company | undefined => {
  const record = asObject(value);
  const name = text(record?.name);
  if (!record || !name) return undefined;
  return { displayName: text(record.company_name) ?? name, name };
};

const FIELDS = [
  "name",
  "employee_name",
  "status",
  "company_email",
  "personal_email",
  "relieving_date",
  "company",
  "department",
  "designation",
  "reports_to",
];
const DEPARTMENT_FIELDS = [
  "name",
  "department_name",
  "company",
  "parent_department",
];
const COMPANY_FIELDS = ["name", "company_name"];
const PAGE = 500;

/** Frappe HR's REST API as the module's `EmployeeSource`. */
export const frappeEmployees = (options: FrappeOptions): EmployeeSource => {
  const get = async (path: string): Promise<unknown> => {
    const response = await fetch(`${options.url}${path}`, {
      headers: {
        ...pangolinHeaders(options.accessToken),
        accept: "application/json",
        authorization: `token ${options.apiKey}:${options.apiSecret}`,
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 404) return undefined;
    if (!response.ok)
      throw new Error(`Frappe answered ${response.status} for ${path}`);
    return asObject(await response.json())?.data;
  };

  const list = async <T>(
    doctype: string,
    fields: string[],
    parse: (row: unknown) => T | undefined,
  ): Promise<T[]> => {
    const all: T[] = [];
    for (let start = 0; ; start += PAGE) {
      const query = new URLSearchParams({
        fields: JSON.stringify(fields),
        limit_page_length: String(PAGE),
        limit_start: String(start),
        order_by: "name asc",
      });
      const page = await get(`/api/resource/${doctype}?${query}`);
      // A missing list (a 404, or a 200 with no `data`) must fail the pass:
      // read as "nobody works here", the reconcile would act on nobody.
      if (!Array.isArray(page))
        throw new Error(
          `Frappe returned no ${doctype.toLowerCase()} list from ${start}`,
        );
      for (const row of page) {
        const item = parse(row);
        if (item) all.push(item);
      }
      if (page.length < PAGE) break;
    }
    return all;
  };

  return {
    employee: async (name: string): Promise<Employee | undefined> =>
      // Frappe 16 routes a document at a trailing slash; without it the
      // request is redirected first.
      toEmployee(
        await get(`/api/resource/Employee/${encodeURIComponent(name)}/`),
      ),

    employees: () => list("Employee", FIELDS, toEmployee),
    departments: () => list("Department", DEPARTMENT_FIELDS, toDepartment),
    companies: () => list("Company", COMPANY_FIELDS, toCompany),
  };
};
