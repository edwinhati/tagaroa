import { eq } from "drizzle-orm";

import type { Database } from "../../../../../platform/database/database.module";
import { team } from "./schema";

/**
 * The unit and every unit above it, nearest first (ADR 0005). It stops at a repeated
 * unit, so a loop in the tree cannot hang a caller.
 */
// ponytail: one query per level; a recursive CTE if trees grow deeper than a few levels.
export const unitLineage = async (
  database: Database,
  teamId: string,
): Promise<string[]> => {
  const lineage: string[] = [];
  for (let id: string | null = teamId; id && !lineage.includes(id);) {
    lineage.push(id);
    const [row] = await database
      .select({ parent: team.parentTeamId })
      .from(team)
      .where(eq(team.id, id))
      .limit(1);
    id = row?.parent ?? null;
  }
  return lineage;
};
