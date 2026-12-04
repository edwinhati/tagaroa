import { expect, test, type Page } from "@playwright/test";
import { hideDevOverlays } from "@repo/test-support/axe-audit";
import {
  E2E_ORIGINS,
  e2eOperator,
  TEST_DATABASE_URL,
} from "@repo/test-support/e2e-stack";
import { signInOperator } from "@repo/test-support/sign-in";
import { SQL } from "bun";

// A read that is running or failed is not an empty one, and a password shown
// once is not lost to either.
const operator = e2eOperator();
const adminOrigin = E2E_ORIGINS.admin;
const coreOrigin = E2E_ORIGINS.core;

// React Query tries a failing read three more times, about seven seconds.
const AFTER_RETRIES = { timeout: 20_000 };

const fail = (page: Page, url: string | RegExp) =>
  page.route(url, (route) =>
    route.fulfill({ status: 500, json: { message: "unavailable" } }),
  );

const issuePerson = async (page: Page) => {
  const email = `unread-${crypto.randomUUID()}@tagaroa.test`;
  const created = await page.request.post(
    `${coreOrigin}/api/auth/admin/create-user`,
    {
      data: {
        data: { personalEmail: `personal.${email}` },
        email,
        name: "Unread Person",
        password: "unread-password-12",
      },
      headers: { origin: adminOrigin },
    },
  );
  expect(created.ok(), await created.text()).toBe(true);
  const { user } = await created.json();
  return { email, id: user.id as string };
};

test.beforeEach(async ({ page, context }) => {
  test.setTimeout(90_000);
  await hideDevOverlays(context);
  await signInOperator(page, operator, adminOrigin);
});

test("revoking every session empties the list the person page shows", async ({
  page,
  playwright,
}) => {
  const person = await issuePerson(page);
  const device = await playwright.request.newContext();
  const signedIn = await device.post(`${coreOrigin}/api/auth/sign-in/email`, {
    data: { email: person.email, password: "unread-password-12" },
    headers: { origin: adminOrigin },
  });
  expect(signedIn.ok()).toBe(true);
  await device.dispose();

  await page.goto(`${adminOrigin}/identity-access/people/${person.id}`);
  await page.getByRole("tab", { name: "Sign-in" }).click();
  await expect(
    page.getByRole("button", { name: "Revoke", exact: true }),
  ).toHaveCount(1);
  await page
    .getByRole("button", { name: "Revoke all sessions", exact: true })
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Revoke all sessions" })
    .click();
  await expect(page.getByText("No active sessions.")).toBeVisible();
});

test("a reissue says what it does not know, and cannot be closed half-way", async ({
  page,
}) => {
  const person = await issuePerson(page);
  await fail(page, "**/personal-email");
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/auth/admin/set-user-password", async (route) => {
    await held;
    await route.continue();
  });

  await page.goto(`${adminOrigin}/identity-access/people/${person.id}`);
  await page
    .getByRole("button", { name: "Issue new password", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText("Where the new password is sent could not be read."),
  ).toBeVisible(AFTER_RETRIES);
  await expect(dialog.getByText("No personal email is on file")).toHaveCount(0);

  let reads = 0;
  page.on("request", (request) => {
    if (request.url().includes("/api/auth/admin/get-user?")) reads += 1;
  });
  await dialog.getByRole("button", { name: "Issue new password" }).click();
  await expect(dialog.getByRole("button", { name: "Issuing…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  release();
  await expect(dialog.getByText("New password issued")).toBeVisible();
  await expect(dialog.getByText(/^[A-Za-z0-9_-]{22}$/)).toBeVisible();
  // The page around the dialog is read again only once the password is
  // dismissed: a read that failed would take the dialog with it.
  expect(reads).toBe(0);
  const refreshed = page.waitForRequest("**/api/auth/admin/get-user?**");
  await page.keyboard.press("Escape");
  await refreshed;
  // A toast is a dialog too, so the one that must go is named.
  await expect(dialog.getByText("New password issued")).toHaveCount(0);
});

for (const { where, path, read } of [
  {
    where: "person page",
    path: (person: { email: string; id: string }) => `people/${person.id}`,
    read: "**/api/auth/admin/get-user?**",
  },
  {
    where: "People list",
    path: (person: { email: string; id: string }) =>
      `people?q=${encodeURIComponent(person.email)}`,
    read: "**/api/auth/admin/list-users?**",
  },
])
  test(`a reissued password stays on screen when the ${where} cannot be read`, async ({
    page,
  }) => {
    const person = await issuePerson(page);
    await page.goto(`${adminOrigin}/identity-access/${path(person)}`);
    if (where === "People list") {
      await page
        .getByRole("button", { name: `Actions for ${person.email}` })
        .click();
      await page.getByRole("menuitem", { name: "Issue new password" }).click();
    } else
      await page
        .getByRole("button", { name: "Issue new password", exact: true })
        .click();
    const dialog = page.getByRole("dialog");
    const issue = dialog.getByRole("button", { name: "Issue new password" });
    await expect(issue).toBeVisible();

    let reads = 0;
    await page.route(read, (route) => {
      reads += 1;
      return route.fulfill({ status: 500, json: { message: "unavailable" } });
    });
    // Back on the tab long enough later that what the page read is stale.
    const comeBack = () =>
      page.evaluate(() => {
        const now = Date.now();
        Date.now = () => now + 120_000;
        window.dispatchEvent(new Event("visibilitychange"));
      });
    await comeBack();
    await expect.poll(() => reads).toBeGreaterThan(0);
    await issue.click();
    const password = dialog.getByText(/^[A-Za-z0-9_-]{22}$/);
    await expect(password).toBeVisible();
    // The read already running was stopped, and coming back starts no other.
    const before = reads;
    await comeBack();
    // Longer than the read would have taken to try again and fail for good.
    await page.waitForTimeout(8_000);
    expect(reads).toBe(before);
    await expect(password).toBeVisible();

    await page.unroute(read);
    const refreshed = page.waitForRequest(read);
    await dialog.getByRole("button", { name: "Done" }).click();
    await refreshed;
    await expect(dialog.getByText("New password issued")).toHaveCount(0);
  });

test("issuing an account cannot be closed half-way", async ({ page }) => {
  const email = `unread-${crypto.randomUUID()}@tagaroa.test`;
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/auth/admin/create-user", async (route) => {
    await held;
    await route.continue();
  });

  await page.goto(`${adminOrigin}/identity-access/people`);
  await page.getByRole("button", { name: "Issue an account" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Work email").fill(email);
  await dialog.getByLabel("Personal email").fill(`personal.${email}`);
  await dialog.getByRole("button", { name: "Issue account" }).click();
  await expect(dialog.getByRole("button", { name: "Issuing…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  release();
  await expect(dialog.getByText("Account issued")).toBeVisible();
  await expect(dialog.getByText(/^[A-Za-z0-9_-]{22}$/)).toBeVisible();
});

for (const { failing, url, message } of [
  {
    failing: "list",
    url: "**/api/auth-management/recoveries",
    message: "The factor recovery requests could not be loaded",
  },
  {
    failing: "page",
    url: "**/api/directory/dashboard**",
    message: "The reviews could not be loaded",
  },
])
  test(`an approved recovery keeps its password on screen when the ${failing} then fails`, async ({
    page,
  }) => {
    const password = "recovery-password-shown-once-0001";
    let approved = false;
    await page.route("**/api/auth-management/recoveries", (route) =>
      route.fulfill({
        json: {
          data: [
            {
              approvalEvidence: null,
              approvedBy: null,
              completedAt: null,
              evidence: "Called back on file",
              expired: false,
              expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
              id: "recovery-1",
              reason: "Lost device",
              requestedAt: new Date().toISOString(),
              requestedBy: "another-operator",
              userId: "someone",
            },
          ],
        },
      }),
    );
    await page.route(
      "**/api/auth-management/recoveries/recovery-1/approve",
      (route) => {
        approved = true;
        return route.fulfill({
          json: {
            data: {
              onboarding: { destination: null, queued: false },
              temporaryPassword: password,
            },
          },
        });
      },
    );

    await page.route(url, (route) =>
      approved
        ? route.fulfill({ status: 500, json: { message: "unavailable" } })
        : route.fallback(),
    );

    const sql = new SQL(TEST_DATABASE_URL);
    await sql`update auth."user" set role = 'super-admin' where email = ${operator.email}`;
    try {
      await page.goto(`${adminOrigin}/identity-access/reviews`);
      await page.getByRole("button", { name: "Verify and approve" }).click();
      const dialog = page.getByRole("dialog");
      await dialog
        .getByLabel("Independent verification evidence")
        .fill("Called back on the number on file");
      await dialog.getByRole("checkbox").click();
      await dialog
        .getByRole("button", { name: "Approve and replace factors" })
        .click();
      await expect(dialog.getByText(password)).toBeVisible();
      await expect(page.getByText(message)).toBeAttached(AFTER_RETRIES);
      await expect(dialog.getByText(password)).toBeVisible();
    } finally {
      await sql`update auth."user" set role = 'admin' where email = ${operator.email}`;
      await sql.close();
    }
  });

test("approving a recovery cannot be closed before its password is shown", async ({
  page,
}) => {
  const password = "recovery-password-shown-once-0002";
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/auth-management/recoveries", (route) =>
    route.fulfill({
      json: {
        data: [
          {
            approvalEvidence: null,
            approvedBy: null,
            completedAt: null,
            evidence: "Called back on file",
            expired: false,
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
            id: "recovery-2",
            reason: "Lost device",
            requestedAt: new Date().toISOString(),
            requestedBy: "another-operator",
            userId: "someone",
          },
        ],
      },
    }),
  );
  await page.route(
    "**/api/auth-management/recoveries/recovery-2/approve",
    async (route) => {
      await held;
      await route.fulfill({
        json: {
          data: {
            onboarding: { destination: null, queued: false },
            temporaryPassword: password,
          },
        },
      });
    },
  );

  const sql = new SQL(TEST_DATABASE_URL);
  await sql`update auth."user" set role = 'super-admin' where email = ${operator.email}`;
  try {
    await page.goto(`${adminOrigin}/identity-access/reviews`);
    await page.getByRole("button", { name: "Verify and approve" }).click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByLabel("Independent verification evidence")
      .fill("Called back on the number on file");
    await dialog.getByRole("checkbox").click();
    // Escape in the same task as the submit, before the dialog can render that
    // it is waiting.
    await dialog.locator("form").evaluate((form) => {
      (form as HTMLFormElement).requestSubmit();
      form.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }),
      );
    });
    await expect(
      dialog.getByRole("button", { name: "Approving…" }),
    ).toBeVisible();
    release();
    await expect(dialog.getByText(password)).toBeVisible();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog.getByText(password)).toHaveCount(0);
  } finally {
    release();
    await sql`update auth."user" set role = 'admin' where email = ${operator.email}`;
    await sql.close();
  }
});

test("a role saved after its editor was closed leaves the next editor open", async ({
  page,
}) => {
  const role = (id: string, name: string) => ({
    archivedAt: null,
    assignmentCount: 0,
    description: "A role for this test",
    id,
    key: id,
    name,
    permissions: [],
    privileged: false,
    system: false,
  });
  await page.route("**/api/access-control/policy", async (route) => {
    const response = await route.fetch();
    const { data } = await response.json();
    const [permission] = data.permissions;
    await route.fulfill({
      response,
      json: {
        data: {
          ...data,
          roles: [role("late-a", "Late A"), role("late-b", "Late B")].map(
            (row) => ({ ...row, permissions: [permission.key] }),
          ),
        },
      },
    });
  });
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/access-control/roles/late-a", async (route) => {
    await held;
    await route.fulfill({ json: { data: role("late-a", "Late A") } });
  });

  const sql = new SQL(TEST_DATABASE_URL);
  await sql`update auth."user" set role = 'super-admin' where email = ${operator.email}`;
  try {
    await page.goto(`${adminOrigin}/identity-access/business-access/roles`);
    const edit = (name: string) =>
      page
        .getByRole("row", { name })
        .getByRole("button", { name: "Edit role" })
        .click();
    const dialog = page.getByRole("dialog");
    await edit("Late A");
    await dialog.getByRole("button", { name: "Save role" }).click();
    await expect(dialog.getByRole("button", { name: "Saving…" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await edit("Late B");
    await dialog.getByLabel("Name").fill("Typed and not saved");
    release();
    await expect(page.getByText("Role updated")).toBeVisible();
    // Longer than the closing dialog takes to leave.
    await page.waitForTimeout(1_000);
    await expect(dialog.getByLabel("Name")).toHaveValue("Typed and not saved");
  } finally {
    release();
    await sql`update auth."user" set role = 'admin' where email = ${operator.email}`;
    await sql.close();
  }
});

test("an edit saved after its dialog was closed leaves a new password on screen", async ({
  page,
}) => {
  const person = await issuePerson(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/auth/admin/update-user", async (route) => {
    await held;
    await route.continue();
  });

  await page.goto(`${adminOrigin}/identity-access/people/${person.id}`);
  await page.getByRole("button", { name: "Edit account", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Renamed Slowly");
  const asked = page.waitForRequest("**/api/auth/admin/update-user");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await asked;
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await page
    .getByRole("button", { name: "Issue new password", exact: true })
    .click();
  await dialog.getByRole("button", { name: "Issue new password" }).click();
  const password = dialog.getByText(/^[A-Za-z0-9_-]{22}$/);
  await expect(password).toBeVisible();
  release();
  await expect(page.getByText(/^Updated account details/)).toBeVisible();
  // Longer than a closing dialog takes to leave.
  await page.waitForTimeout(1_000);
  await expect(password).toBeVisible();
});

test("a position saved after its dialog was closed leaves the next one open", async ({
  page,
}) => {
  const person = await issuePerson(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/directory/positions/**", async (route) => {
    await held;
    await route.continue();
  });

  await page.goto(`${adminOrigin}/identity-access/people/${person.id}`);
  await page.getByRole("tab", { name: "Access" }).click();
  const open = page.getByRole("button", { name: "Add or edit position" });
  const dialog = page.getByRole("dialog");
  await open.click();
  await dialog.getByLabel("Title").fill("First title");
  const asked = page.waitForRequest("**/api/directory/positions/**");
  await dialog.getByRole("button", { name: "Save position" }).click();
  await asked;
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await open.click();
  await dialog.getByLabel("Title").fill("Typed and not saved");
  release();
  await expect(page.getByText("Position saved")).toBeVisible();
  await page.waitForTimeout(1_000);
  await expect(dialog.getByLabel("Title")).toHaveValue("Typed and not saved");
});

test("lifting the last page's only suppression shows the page before it", async ({
  page,
}) => {
  let total = 26;
  const row = (index: number) => ({
    channel: "email",
    createdAt: new Date().toISOString(),
    destination: `blocked-${index}@tagaroa.test`,
    id: `suppression-${index}`,
    reason: "bounced",
  });
  await page.route("**/api/notifications/suppressions**", (route) => {
    if (route.request().method() === "DELETE") {
      total = 25;
      return route.fulfill({ status: 204 });
    }
    const at = Number(new URL(route.request().url()).searchParams.get("page"));
    const rows = Array.from({ length: total }, (_, index) => row(index));
    return route.fulfill({
      json: {
        data: rows.slice((at - 1) * 25, at * 25),
        links: { first: "", last: "", self: "" },
        meta: {
          hasNext: false,
          hasPrevious: at > 1,
          limit: 25,
          offset: (at - 1) * 25,
          page: at,
          total,
          totalPages: Math.ceil(total / 25),
        },
      },
    });
  });

  await page.goto(`${adminOrigin}/notifications/suppressions?page=2`);
  // The phone layout repeats each row, so only what is shown is counted.
  const last = page.getByText("blocked-25@tagaroa.test").filter({
    visible: true,
  });
  await expect(last).toBeVisible();
  await page
    .getByRole("button", { name: "Allow again" })
    .filter({ visible: true })
    .click();
  await page.getByRole("button", { name: "Lift suppression" }).click();

  await expect(page.getByText("25 suppressed")).toBeVisible();
  await expect(
    page.getByText("blocked-0@tagaroa.test").filter({ visible: true }),
  ).toBeVisible();
  await expect(page.getByText("Page 1 of 1")).toBeVisible();
  await expect(page.getByText("Nobody is suppressed.")).toHaveCount(0);
});

test("an old link past the last People page shows the last page", async ({
  page,
}) => {
  await page.goto(`${adminOrigin}/identity-access/people?page=9999`);
  await expect(page).not.toHaveURL(/page=9999/);
  await expect(page.getByText(/^Page (\d+) of \1$/)).toBeVisible();
  await expect(page.getByText("No accounts match that filter.")).toHaveCount(0);
});
