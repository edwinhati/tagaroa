export const NETWORK_DIRECTORY = Symbol("NETWORK_DIRECTORY");

export interface NetworkGroup {
  id: string;
  name: string;
}

/** A NetBird user as the sync needs it. Service users are never listed. */
export interface NetworkUser {
  id: string;
  email: string | null;
  role: string;
  groups: string[];
  blocked: boolean;
}

/** NetBird's management API, as much of it as ADR 0006 uses. */
export interface NetworkDirectory {
  /** False while the `NETBIRD_*` settings are missing; every call then fails. */
  readonly configured: boolean;
  groups(): Promise<NetworkGroup[]>;
  users(): Promise<NetworkUser[]>;
  /** Replace the user's groups (`auto_groups`) and set whether they are blocked. */
  update(user: NetworkUser): Promise<void>;
}
