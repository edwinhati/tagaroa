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

/** What Frappe HR says about a person now: work fields only, never a personal address. */
export interface HrEmployeeFields {
  displayName: string | null;
  /** `Active`, `Inactive`, `Suspended` or `Left`. */
  status: string;
  company: string | null;
  department: string | null;
  /** `YYYY-MM-DD`, set once someone is leaving. */
  relievingDate: string | null;
}

/**
 * The Frappe HR record a person's account is linked to. `record` is null when Frappe
 * could not be read just now (`missing: "unreadable"`) or no longer has it (`"deleted"`).
 */
export interface HrPersonRecord {
  /** Frappe's id, e.g. `HR-EMP-00001`. */
  employee: string;
  /** The record in Frappe's desk. */
  url: string;
  record: HrEmployeeFields | null;
  missing: "unreadable" | "deleted" | null;
}
