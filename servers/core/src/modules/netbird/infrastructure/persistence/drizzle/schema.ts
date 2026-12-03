import {
  boolean,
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
 * Which NetBird user an account is, linked once by verified email. `blocked` is
 * whether Tagaroa blocked them, so it never unblocks someone blocked by hand.
 */
export const accountLink = netbirdSchema.table("account_link", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  netbirdUserId: text("netbird_user_id").notNull().unique(),
  blocked: boolean("blocked").notNull().default(false),
  linkedAt: timestamp("linked_at").notNull().defaultNow(),
});

/** One row: how the last pass went, across replicas. */
export const syncStatus = netbirdSchema.table("sync_status", {
  id: integer("id").primaryKey().default(1),
  succeededAt: timestamp("succeeded_at"),
  failedAt: timestamp("failed_at"),
  failure: text("failure"),
});
