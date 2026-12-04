/** What core answers about the Frappe HR connection (ADR 0004, ADR 0005). */

/** A Frappe HR Company, as Frappe names it. `name` is its id. */
export interface HrCompany {
  name: string;
  displayName: string;
}

/** Which Frappe Company a subsidiary is synced from. A subsidiary without one is not synced. */
export interface HrCompanyLink {
  organizationId: string;
  company: string;
}

/** Whether the connection is set up, and how its last passes went. */
export interface HrStatus {
  configured: boolean;
  succeededAt: Date | null;
  failedAt: Date | null;
  failure: string | null;
}
