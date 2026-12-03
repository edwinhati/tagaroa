import {
  boolean,
  index,
  integer,
  pgSchema,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";

import {
  organization,
  team,
  user,
} from "../../../../auth/infrastructure/persistence/drizzle/schema";

export const netbirdSchema = pgSchema("netbird");

/**
 * A NetBird group given to a whole subsidiary (`team_id` null) or to a unit and every
 * unit below it (ADR 0006). Deleting the subsidiary or unit deletes the assignment.
 */
export const groupAssignment = netbirdSchema.table(
  "group_assignment",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    teamId: text("team_id").references(() => team.id, { onDelete: "cascade" }),
    groupId: text("group_id").notNull(),
  },
  (table) => [
    unique("group_assignment_scope_group")
      .on(table.organizationId, table.teamId, table.groupId)
      .nullsNotDistinct(),
  ],
);

/**
 * A NetBird user that is a Tagaroa account, linked once by verified email; an account
 * has one per way it signs in to NetBird. `blocked` is whether Tagaroa blocked it, so
 * it never unblocks someone blocked by hand.
 * Deleting the account keeps the row with no account, so that NetBird user stays
 * blocked and is never linked to anyone else. `granted` is the groups Tagaroa gave
 * them, so one no longer assigned anywhere can still be taken away.
 */
export const accountLink = netbirdSchema.table(
  "account_link",
  {
    netbirdUserId: text("netbird_user_id").primaryKey(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    blocked: boolean("blocked").notNull().default(false),
    granted: text("granted").array().notNull().default([]),
    linkedAt: timestamp("linked_at").notNull().defaultNow(),
  },
  (table) => [index("account_link_user_id").on(table.userId)],
);

/** One row: how the last pass went, across replicas. */
export const syncStatus = netbirdSchema.table("sync_status", {
  id: integer("id").primaryKey().default(1),
  succeededAt: timestamp("succeeded_at"),
  failedAt: timestamp("failed_at"),
  failure: text("failure"),
});
