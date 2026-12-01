import { validateEnv } from "../../platform/config/env";
import { createDatabase } from "../../platform/database/database.module";
import * as schema from "../../schema.registry";
import { createAuth } from "./auth";
import { createAuthRepository } from "./infrastructure/persistence/auth.persistence.module";

const env = validateEnv(Bun.env);
export const auth = createAuth(
  createAuthRepository(createDatabase(env.DATABASE_URL, schema)),
  {
    appName: env.AUTH_APP_NAME,
    baseURL: env.BETTER_AUTH_URL,
    nodeEnv: env.NODE_ENV,
    passkeyOrigins: env.PASSKEY_ORIGINS,
    passkeyRpId: env.PASSKEY_RP_ID,
    secret: env.BETTER_AUTH_SECRET,
    signInURL: env.SIGN_IN_URL,
    trustedOrigins: env.TRUSTED_ORIGINS,
    trustedProxies: env.AUTH_TRUSTED_PROXIES,
  },
);
