import {
  objectBody,
  requiredText as required,
} from "@repo/contracts/requests/fields";
import * as z from "zod";

/**
 * `PUT /netbird/assignments`: the NetBird groups a subsidiary (`teamId` null) or one of
 * its units gives its members, replacing what it gave before (ADR 0006).
 */
export const assignGroupsBody = objectBody({
  organizationId: required("Subsidiary"),
  teamId: required("Unit").nullable(),
  groupIds: z
    .array(required("Group"), { error: "Choose NetBird groups." })
    .max(50, { error: "Choose at most 50 groups." }),
});

export type AssignGroupsBody = z.output<typeof assignGroupsBody>;
