import { asObject, messageFor } from "@repo/contracts";
import { REFUSAL_CODES } from "@repo/contracts/identity";

const CANNOT_REACH = "Can't reach the sign-in service. Try again in a moment.";

/**
 * One Better Auth call, with both ways it can fail turned into a sentence: it
 * rejects outright when the server is unreachable, and resolves with an `error`
 * when the server has an opinion.
 */
export async function attemptAuth<TData>(
  call: () => Promise<{ data?: TData | null; error?: unknown }>,
  rejection: string,
): Promise<{ code?: string; data?: TData | null; failure?: string }> {
  let result;
  try {
    result = await call();
  } catch {
    return { failure: CANNOT_REACH };
  }
  if (!result.error) return { data: result.data };

  const code = (result.error as { code?: unknown }).code;
  return {
    ...(typeof code === "string" ? { code } : {}),
    failure: messageFor(result.error, rejection),
  };
}

/** A refusal, with the server's code when it gave one. */
export class AuthCallError extends Error {
  constructor(
    message: string,
    readonly code: string | undefined,
  ) {
    super(message);
    this.name = "AuthCallError";
  }
}

/** Refused because the sign-in is too old: trying again cannot help. */
export const isStaleSignIn = (error: unknown): boolean =>
  error instanceof AuthCallError &&
  error.code === REFUSAL_CODES.sessionNotFresh;

/**
 * The same call for react-query, which needs a failure to throw: the server's
 * sentence when it has one, `failure` otherwise, including when no answer came.
 */
export async function authCall<TData>(
  call: () => Promise<{ data?: TData | null; error?: unknown }>,
  failure: string,
): Promise<TData | null | undefined> {
  let result;
  try {
    result = await call();
  } catch {
    throw new Error(failure);
  }
  if (result.error) {
    const code = asObject(result.error)?.code;
    throw new AuthCallError(
      messageFor(result.error, failure),
      typeof code === "string" ? code : undefined,
    );
  }
  return result.data;
}
