import type { Placement } from "../employee";

/** How the last reconcile passes went. */
export interface SyncStatus {
  succeededAt: Date | null;
  failedAt: Date | null;
  failure: string | null;
}

export const EMPLOYEE_LINKS = Symbol("EMPLOYEE_LINKS");

/**
 * Which account belongs to which HR record. Keyed by the HR record's id rather
 * than the company email, so changing someone's address in HR does not cut
 * them loose from their account. One record, one account, both ways.
 */
export interface EmployeeLinkRepository {
  accountFor(employee: string): Promise<string | null>;
  employeeFor(accountId: string): Promise<string | null>;
  link(employee: string, accountId: string): Promise<void>;
  /** Where HR last placed the record's account, or null if never. */
  placement(employee: string): Promise<Placement | null>;
  setPlacement(employee: string, placement: Placement | null): Promise<void>;
  /** Every synced Frappe Company and its subsidiary; a company not here is not synced. */
  subsidiaries(): Promise<Map<string, string>>;
  /**
   * The department's unit in this subsidiary. A unit in another one, left from when
   * its company synced there, is none: the department gets a unit here instead.
   */
  unitFor(department: string, organizationId: string): Promise<string | null>;
  /** Link the department to this unit, replacing the unit it had. */
  linkUnit(department: string, teamId: string): Promise<void>;
  organizationExists(organizationId: string): Promise<boolean>;
  /** Sync the subsidiary from this company instead of the one before it, or from none. */
  linkCompany(organizationId: string, company: string | null): Promise<void>;
  status(): Promise<SyncStatus>;
  /** Null for a pass that succeeded; otherwise why it did not. */
  recordPass(failure: string | null): Promise<void>;
}
