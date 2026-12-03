import { asObject } from "@repo/contracts";

import type {
  NetworkDirectory,
  NetworkGroup,
  NetworkUser,
} from "../../domain/network-directory.port";

export interface NetBirdOptions {
  url: string;
  token: string;
}

const text = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

/** Anything NetBird sends is read field by field, never trusted whole. */
export const toGroup = (value: unknown): NetworkGroup | undefined => {
  const record = asObject(value);
  const id = text(record?.id);
  return record && id ? { id, name: text(record.name) ?? id } : undefined;
};

export const toUser = (value: unknown): NetworkUser | undefined => {
  const record = asObject(value);
  const id = text(record?.id);
  const role = text(record?.role);
  if (!record || !id || !role || record.is_service_user === true)
    return undefined;
  return {
    blocked: record.is_blocked === true,
    email: text(record.email),
    groups: Array.isArray(record.auto_groups)
      ? record.auto_groups.filter((group) => typeof group === "string")
      : [],
    id,
    role,
  };
};

/** NetBird's management API (https://docs.netbird.io/api) as a `NetworkDirectory`. */
export const netbirdDirectory = (options: NetBirdOptions): NetworkDirectory => {
  // The console shows a failed pass's reason, so each says it was NetBird. A timeout
  // keeps its own name.
  const failed = (message: string) => (error: unknown) => {
    if (error instanceof Error && error.name === "TimeoutError") throw error;
    throw new Error(message);
  };

  const call = async (path: string, init?: RequestInit): Promise<unknown> => {
    const response = await fetch(`${options.url}${path}`, {
      ...init,
      headers: {
        accept: "application/json",
        authorization: `Token ${options.token}`,
        ...(init?.body ? { "content-type": "application/json" } : {}),
      },
      signal: AbortSignal.timeout(10_000),
    }).catch(failed("NetBird could not be reached."));
    if (!response.ok)
      throw new Error(`NetBird answered ${response.status} for ${path}`);
    return response
      .json()
      .catch(failed(`NetBird answered without JSON for ${path}`));
  };

  // A missing list must fail the pass: read as "nobody", it would act on nobody.
  const list = async <T>(
    path: string,
    parse: (row: unknown) => T | undefined,
  ) => {
    const rows = await call(path);
    if (!Array.isArray(rows))
      throw new Error(`NetBird returned no list for ${path}`);
    return rows.flatMap((row) => parse(row) ?? []);
  };

  return {
    configured: true,
    groups: () => list("/api/groups", toGroup),
    users: () => list("/api/users?service_user=false", toUser),
    update: async (user) => {
      await call(`/api/users/${encodeURIComponent(user.id)}`, {
        body: JSON.stringify({
          auto_groups: user.groups,
          is_blocked: user.blocked,
          role: user.role,
        }),
        method: "PUT",
      });
    },
  };
};
