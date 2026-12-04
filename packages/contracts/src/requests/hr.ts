import {
  objectBody,
  requiredText as required,
} from "@repo/contracts/requests/fields";
import type * as z from "zod";

/**
 * `PUT /hr/companies`: the Frappe Company a subsidiary is synced from, replacing the
 * one before it, or null to stop syncing it (ADR 0005).
 */
export const linkCompanyBody = objectBody({
  organizationId: required("Subsidiary"),
  company: required("Company").nullable(),
});

export type LinkCompanyBody = z.output<typeof linkCompanyBody>;
