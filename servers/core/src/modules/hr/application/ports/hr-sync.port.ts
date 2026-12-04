export const HR_SYNC = Symbol("HR_SYNC");

/** Start a pass now rather than at the next hour. A pass under way is not repeated. */
export interface HrSync {
  now(): void;
}
