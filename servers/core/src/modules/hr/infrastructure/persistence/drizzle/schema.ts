import { integer, pgSchema, text, timestamp } from "drizzle-orm/pg-core";

import {
  organization,
  team,
  user,
} from "../../../../auth/infrastructure/persistence/drizzle/schema";

export const hrSchema = pgSchema("hr");

/**
 * One row per HR record that has an account. Deleting the account deletes the
 * link, so a record whose account was removed is issued a fresh one only if HR
 * still shows it active and the address is free.
 *
 * `organizationId` and `teamId` are where HR last placed the person (ADR 0005), so a
 * transfer leaves only that, never a membership an administrator added by hand.
 */
export const employeeAccount = hrSchema.table("employee_account", {
  employee: text("employee").primaryKey(),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => user.id, { onDelete: "cascade" }),
  linkedAt: timestamp("linked_at").notNull().defaultNow(),
  organizationId: text("organization_id").references(() => organization.id, {
    onDelete: "set null",
  }),
  teamId: text("team_id").references(() => team.id, { onDelete: "set null" }),
});

/**
 * Which subsidiary a Frappe Company is. A company with no row is not synced: its
 * departments make no units and its employees are placed nowhere.
 */
export const companySubsidiary = hrSchema.table("company_subsidiary", {
  company: text("company").primaryKey(),
  organizationId: text("organization_id")
    .notNull()
    .unique()
    .references(() => organization.id, { onDelete: "cascade" }),
});

/**
 * Which unit a Frappe Department is. The sync adds a row for each department it
 * creates a unit for; an administrator adds one to match an existing team instead.
 */
export const departmentUnit = hrSchema.table("department_unit", {
  department: text("department").primaryKey(),
  teamId: text("team_id")
    .notNull()
    .unique()
    .references(() => team.id, { onDelete: "cascade" }),
});

/** One row: how the last reconcile pass went, across replicas. */
export const hrSyncStatus = hrSchema.table("sync_status", {
  id: integer("id").primaryKey().default(1),
  succeededAt: timestamp("succeeded_at"),
  failedAt: timestamp("failed_at"),
  failure: text("failure"),
});
