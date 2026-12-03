import type { NetBirdOptions } from "../netbird/netbird";

export const NETBIRD_OPTIONS = Symbol("NETBIRD_OPTIONS");

/** Null until both `NETBIRD_*` settings are set; the module is then inert. */
export type NetBirdConfig = NetBirdOptions | null;
