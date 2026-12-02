import type { Placement } from "../../../auth/org-structure.facade";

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
  setPlacement(employee: string, placement: Placement): Promise<void>;
  /** Every synced Frappe Company and its subsidiary; a company not here is not synced. */
  subsidiaries(): Promise<Map<string, string>>;
  unitFor(department: string): Promise<string | null>;
  linkUnit(department: string, teamId: string): Promise<void>;
}
