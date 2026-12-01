import { expect, test } from "bun:test";

import { validateEnv } from "../../../platform/config/env";
import { webhookUrl } from "./notification.options";

// Twilio signs the StatusCallback it was sent, and the webhook check rebuilds
// that URL with the same call. A `//` from a trailing slash in the setting
// would still be one URL to both, but not the route Nest serves.
test("a trailing slash on the webhook setting gives one slash before the provider", () => {
  const { NOTIFICATION_WEBHOOK_URL } = validateEnv({
    BETTER_AUTH_SECRET: "a".repeat(32),
    BETTER_AUTH_URL: "https://dev.example",
    DATABASE_URL: "postgresql://tagaroa:tagaroa@localhost/tagaroa",
    NOTIFICATION_WEBHOOK_URL: "https://dev.example/api/notifications/webhooks/",
  });

  expect(webhookUrl(NOTIFICATION_WEBHOOK_URL, "twilio")).toBe(
    "https://dev.example/api/notifications/webhooks/twilio",
  );
});
