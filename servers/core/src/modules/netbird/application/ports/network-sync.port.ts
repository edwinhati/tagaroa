export const NETWORK_SYNC = Symbol("NETWORK_SYNC");

/** Start a pass now rather than at the next minute. A pass under way is not repeated. */
export interface NetworkSync {
  now(): void;
}
