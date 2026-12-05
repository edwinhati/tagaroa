import { isIP } from "node:net";

export interface AppEnv {
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  DATABASE_URL: string;
  NODE_ENV: "development" | "production" | "test";
  PORT: number;
  TRUSTED_ORIGINS: string[];
  /** One or more browser origins allowed for WebAuthn (door + workspace). */
  PASSKEY_ORIGINS: string[];
  PASSKEY_RP_ID: string;
  /**
   * The door's sign-in page. Another app signing in with Tagaroa (OIDC) is sent
   * here, and back once the person is signed in.
   */
  SIGN_IN_URL: string;
  /**
   * The proxy hops in front of core whose `X-Forwarded-For` entries are
   * skipped when resolving a client IP. The rate limiter keys on that IP.
   */
  AUTH_TRUSTED_PROXIES: string[];
  /**
   * The name authenticator apps and passkey managers list accounts under, so
   * someone enrolled in two environments can tell them apart. Defaults to
   * "Tagaroa".
   */
  AUTH_APP_NAME?: string;

  /** Whether this process drains the notification queue. */
  NOTIFICATION_WORKER: boolean;
  NOTIFICATION_DEFAULT_LOCALE: string;
  NOTIFICATION_MAX_ATTEMPTS: number;
  NOTIFICATION_POLL_MS: number;
  NOTIFICATION_BATCH_SIZE: number;
  /** Public base URL of the provider webhooks; Twilio signs the URL it was given. */
  NOTIFICATION_WEBHOOK_URL: string;

  // Providers. Every one is optional: a channel without credentials writes to
  // the log instead (production refuses it), so the repo runs with none set.
  RESEND_API_KEY?: string;
  RESEND_FROM?: string;
  RESEND_WEBHOOK_SECRET?: string;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_FROM?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  WHATSAPP_TOKEN?: string;
  WHATSAPP_API_VERSION: string;
  WHATSAPP_APP_SECRET?: string;
  WHATSAPP_VERIFY_TOKEN?: string;

  // Frappe HR, the employee record of truth. All four or none: without them
  // nothing is synced and the webhook refuses every request.
  FRAPPE_URL?: string;
  FRAPPE_API_KEY?: string;
  FRAPPE_API_SECRET?: string;
  FRAPPE_WEBHOOK_SECRET?: string;
  // Optional: a Pangolin access token, `<id>.<token>`, when the Frappe site is
  // behind Pangolin.
  FRAPPE_ACCESS_TOKEN?: string;

  // NetBird's management API (ADR 0006). Both or none: without them nobody's
  // NetBird groups are synced. The token is a service user's, with the admin role.
  NETBIRD_URL?: string;
  NETBIRD_API_TOKEN?: string;
}

const required = (config: Record<string, unknown>, key: string): string => {
  const value = config[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${key} is required`);
  }
  return value;
};

const optional = (
  config: Record<string, unknown>,
  key: string,
): string | undefined => {
  const value = config[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
};

const positiveInteger = (
  config: Record<string, unknown>,
  key: string,
  fallback: number,
  max = Number.MAX_SAFE_INTEGER,
): number => {
  // Empty (`VAR=`) is unset, as `optional()` reads it.
  const raw = config[key];
  const value = Number(raw === undefined || raw === "" ? fallback : raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${key} must be a positive integer`);
  }
  if (value > max) throw new Error(`${key} must be at most ${max}`);
  return value;
};

/**
 * A channel is configured or it is not. Half of it — a Resend key with no from
 * address — passes startup and fails at the one moment a message matters.
 */
const allOrNothing = (
  config: Record<string, unknown>,
  keys: readonly string[],
): void => {
  const set = keys.filter((key) => optional(config, key) !== undefined);
  if (set.length > 0 && set.length < keys.length) {
    throw new Error(`${keys.join(", ")} must be set together`);
  }
};

const validUrl = (value: string, key: string): string => {
  try {
    return new URL(value).toString().replace(/\/$/, "");
  } catch {
    throw new Error(`${key} must be a valid URL`);
  }
};

// Caddy's `private_ranges`, which is what infra/web/Caddyfile trusts. Core is
// reachable only through Caddy, so every private hop it reports is ours.
const PRIVATE_RANGES =
  "10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,127.0.0.0/8,fc00::/7,::1/128";

const validCidr = (value: string): string => {
  const [address = "", prefix, ...rest] = value.split("/");
  const version = isIP(address);
  const bits = version === 6 ? 128 : 32;
  if (
    version === 0 ||
    rest.length > 0 ||
    (prefix !== undefined && !(/^\d+$/.test(prefix) && Number(prefix) <= bits))
  ) {
    throw new Error("AUTH_TRUSTED_PROXIES must list IP addresses or CIDRs");
  }
  return value;
};

export const validateEnv = (config: Record<string, unknown>): AppEnv => {
  const databaseUrl = validUrl(
    required(config, "DATABASE_URL"),
    "DATABASE_URL",
  );
  if (
    !databaseUrl.startsWith("postgres://") &&
    !databaseUrl.startsWith("postgresql://")
  ) {
    throw new Error("DATABASE_URL must use PostgreSQL");
  }

  const secret = required(config, "BETTER_AUTH_SECRET");
  if (secret.length < 32) {
    throw new Error("BETTER_AUTH_SECRET must be at least 32 characters");
  }

  const nodeEnv = config.NODE_ENV ?? "development";
  if (!["development", "production", "test"].includes(String(nodeEnv))) {
    throw new Error("NODE_ENV must be development, production, or test");
  }

  const port = Number(config.PORT ?? 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("PORT must be an integer between 1 and 65535");
  }

  const authUrl = validUrl(
    required(config, "BETTER_AUTH_URL"),
    "BETTER_AUTH_URL",
  );
  // Empty is unset and a stray comma is no entry, as for PASSKEY_ORIGINS.
  const trustedOrigins = (
    optional(config, "TRUSTED_ORIGINS") ?? new URL(authUrl).origin
  )
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map((origin) => validUrl(origin, "TRUSTED_ORIGINS"));
  if (trustedOrigins.length === 0) {
    throw new Error("TRUSTED_ORIGINS must list at least one origin.");
  }
  // Nest's CSRF guard (application.ts) takes only exact origins and refuses
  // the rest at startup, in every environment.
  for (const origin of trustedOrigins) {
    if (origin !== new URL(origin).origin || origin.includes("*")) {
      throw new Error("TRUSTED_ORIGINS must contain exact origins");
    }
  }
  // WebAuthn origin(s). Account settings registers on the workspace; sign-in
  // asserts on the door. A single pinned door origin would reject workspace.
  // PASSKEY_ORIGINS wins; PASSKEY_ORIGIN alone is merged with local workspace
  // defaults so an old door-only .env still allows Account settings.
  const defaultPasskeyOrigins =
    "http://localhost:3000,http://localhost:3001,http://localhost:3002";
  const passkeyOriginsRaw =
    optional(config, "PASSKEY_ORIGINS") ??
    (optional(config, "PASSKEY_ORIGIN")
      ? nodeEnv === "production"
        ? optional(config, "PASSKEY_ORIGIN")!
        : `${optional(config, "PASSKEY_ORIGIN")},${defaultPasskeyOrigins}`
      : defaultPasskeyOrigins);
  const passkeyOrigins = [
    ...new Set(
      String(passkeyOriginsRaw)
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean)
        .map((origin) => validUrl(origin, "PASSKEY_ORIGINS")),
    ),
  ];
  if (passkeyOrigins.length === 0) {
    throw new Error("PASSKEY_ORIGINS must list at least one browser origin.");
  }
  const passkeyRpId =
    optional(config, "PASSKEY_RP_ID") ?? new URL(passkeyOrigins[0]!).hostname;
  // A stray comma is no entry, as for TRUSTED_ORIGINS; a list of nothing is refused.
  const trustedProxies = (
    optional(config, "AUTH_TRUSTED_PROXIES") ?? PRIVATE_RANGES
  )
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map(validCidr);
  if (trustedProxies.length === 0) {
    throw new Error("AUTH_TRUSTED_PROXIES must list IP addresses or CIDRs");
  }
  const signInUrl = validUrl(
    optional(config, "SIGN_IN_URL") ?? "http://localhost:3001/",
    "SIGN_IN_URL",
  );

  if (nodeEnv === "production") {
    required(config, "TRUSTED_ORIGINS");
    if (
      !optional(config, "PASSKEY_ORIGINS") &&
      !optional(config, "PASSKEY_ORIGIN")
    ) {
      throw new Error("PASSKEY_ORIGINS is required in production");
    }
    required(config, "PASSKEY_RP_ID");
    required(config, "SIGN_IN_URL");
    // The door calls core from this origin, so it must be a trusted one.
    if (!trustedOrigins.includes(new URL(signInUrl).origin)) {
      throw new Error("SIGN_IN_URL must be on a TRUSTED_ORIGINS origin");
    }
    const auth = new URL(authUrl);
    if (auth.protocol !== "https:" || auth.username || auth.password) {
      throw new Error(
        "BETTER_AUTH_URL must use HTTPS without credentials in production",
      );
    }
    for (const [key, origins] of [
      ["TRUSTED_ORIGINS", trustedOrigins],
      ["PASSKEY_ORIGINS", passkeyOrigins],
    ] as const) {
      for (const origin of origins) {
        const url = new URL(origin);
        if (
          url.protocol !== "https:" ||
          origin !== url.origin ||
          url.hostname.includes("*")
        ) {
          throw new Error(
            `${key} must contain exact HTTPS origins in production`,
          );
        }
      }
    }
    // The session cookie is host-only on the API host (see createAuth) and
    // SameSite=Lax, so an app that is not same-site with it could sign in but
    // never see the session. Under the API host is the simple sufficient rule.
    const apiHost = auth.hostname;
    for (const origin of trustedOrigins) {
      const hostname = new URL(origin).hostname;
      if (hostname !== apiHost && !hostname.endsWith(`.${apiHost}`)) {
        throw new Error(
          "TRUSTED_ORIGINS must be the BETTER_AUTH_URL host or its subdomains in production",
        );
      }
    }
    for (const origin of passkeyOrigins) {
      const hostname = new URL(origin).hostname;
      if (
        !trustedOrigins.includes(origin) ||
        passkeyRpId === "localhost" ||
        !passkeyRpId.includes(".") ||
        !(hostname === passkeyRpId || hostname.endsWith(`.${passkeyRpId}`))
      ) {
        throw new Error(
          "PASSKEY_ORIGINS must be trusted origins within PASSKEY_RP_ID in production",
        );
      }
    }
  }

  allOrNothing(config, ["RESEND_API_KEY", "RESEND_FROM"]);
  allOrNothing(config, [
    "TWILIO_ACCOUNT_SID",
    "TWILIO_AUTH_TOKEN",
    "TWILIO_FROM",
  ]);
  allOrNothing(config, ["WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_TOKEN"]);
  allOrNothing(config, [
    "FRAPPE_URL",
    "FRAPPE_API_KEY",
    "FRAPPE_API_SECRET",
    "FRAPPE_WEBHOOK_SECRET",
  ]);
  const frappeUrl = optional(config, "FRAPPE_URL");
  // The webhook can cause an account to be issued or offboarded, so its secret
  // is held to the same floor as the session secret, and in production the API
  // key never crosses the network in clear.
  const frappeSecret = optional(config, "FRAPPE_WEBHOOK_SECRET");
  if (frappeSecret !== undefined && frappeSecret.length < 32) {
    throw new Error("FRAPPE_WEBHOOK_SECRET must be at least 32 characters");
  }
  if (
    frappeUrl !== undefined &&
    nodeEnv === "production" &&
    new URL(validUrl(frappeUrl, "FRAPPE_URL")).protocol !== "https:"
  ) {
    throw new Error("FRAPPE_URL must use HTTPS in production");
  }
  allOrNothing(config, ["NETBIRD_URL", "NETBIRD_API_TOKEN"]);
  const netbirdUrl = optional(config, "NETBIRD_URL");
  if (
    netbirdUrl !== undefined &&
    nodeEnv === "production" &&
    new URL(validUrl(netbirdUrl, "NETBIRD_URL")).protocol !== "https:"
  ) {
    throw new Error("NETBIRD_URL must use HTTPS in production");
  }
  const frappeToken = optional(config, "FRAPPE_ACCESS_TOKEN");
  if (frappeToken !== undefined && !/^[^.]+\.[^.]+$/.test(frappeToken)) {
    throw new Error("FRAPPE_ACCESS_TOKEN must be <id>.<token>");
  }

  return {
    BETTER_AUTH_SECRET: secret,
    BETTER_AUTH_URL: authUrl,
    DATABASE_URL: databaseUrl,
    NODE_ENV: nodeEnv as AppEnv["NODE_ENV"],
    PORT: port,
    TRUSTED_ORIGINS: trustedOrigins,
    PASSKEY_ORIGINS: passkeyOrigins,
    PASSKEY_RP_ID: passkeyRpId,
    SIGN_IN_URL: signInUrl,
    AUTH_APP_NAME: optional(config, "AUTH_APP_NAME"),
    AUTH_TRUSTED_PROXIES: trustedProxies,

    NOTIFICATION_BATCH_SIZE: positiveInteger(
      config,
      "NOTIFICATION_BATCH_SIZE",
      20,
    ),
    NOTIFICATION_DEFAULT_LOCALE:
      optional(config, "NOTIFICATION_DEFAULT_LOCALE") ?? "en",
    NOTIFICATION_MAX_ATTEMPTS: positiveInteger(
      config,
      "NOTIFICATION_MAX_ATTEMPTS",
      5,
    ),
    // A timer longer than 2^31 - 1 ms is clamped to 1 ms, which would poll the
    // queue in a tight loop rather than rarely.
    NOTIFICATION_POLL_MS: positiveInteger(
      config,
      "NOTIFICATION_POLL_MS",
      2000,
      2_147_483_647,
    ),
    NOTIFICATION_WEBHOOK_URL: validUrl(
      optional(config, "NOTIFICATION_WEBHOOK_URL") ??
        `${authUrl}/api/notifications/webhooks`,
      "NOTIFICATION_WEBHOOK_URL",
    ),
    NOTIFICATION_WORKER: String(config.NOTIFICATION_WORKER ?? "1") !== "0",

    RESEND_API_KEY: optional(config, "RESEND_API_KEY"),
    RESEND_FROM: optional(config, "RESEND_FROM"),
    RESEND_WEBHOOK_SECRET: optional(config, "RESEND_WEBHOOK_SECRET"),
    TWILIO_ACCOUNT_SID: optional(config, "TWILIO_ACCOUNT_SID"),
    TWILIO_AUTH_TOKEN: optional(config, "TWILIO_AUTH_TOKEN"),
    TWILIO_FROM: optional(config, "TWILIO_FROM"),
    WHATSAPP_API_VERSION: optional(config, "WHATSAPP_API_VERSION") ?? "v21.0",
    WHATSAPP_APP_SECRET: optional(config, "WHATSAPP_APP_SECRET"),
    WHATSAPP_PHONE_NUMBER_ID: optional(config, "WHATSAPP_PHONE_NUMBER_ID"),
    WHATSAPP_TOKEN: optional(config, "WHATSAPP_TOKEN"),
    WHATSAPP_VERIFY_TOKEN: optional(config, "WHATSAPP_VERIFY_TOKEN"),

    FRAPPE_API_KEY: optional(config, "FRAPPE_API_KEY"),
    FRAPPE_API_SECRET: optional(config, "FRAPPE_API_SECRET"),
    FRAPPE_URL: frappeUrl && validUrl(frappeUrl, "FRAPPE_URL"),
    FRAPPE_WEBHOOK_SECRET: optional(config, "FRAPPE_WEBHOOK_SECRET"),
    FRAPPE_ACCESS_TOKEN: frappeToken,
    NETBIRD_URL: netbirdUrl && validUrl(netbirdUrl, "NETBIRD_URL"),
    NETBIRD_API_TOKEN: optional(config, "NETBIRD_API_TOKEN"),
  };
};
