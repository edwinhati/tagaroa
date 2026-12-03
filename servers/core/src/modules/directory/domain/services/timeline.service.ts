import { type TimelineEntry } from "@repo/contracts/directory";

import { type Person } from "../entities/person.entity";

/**
 * An audit entry as the timeline needs it.
 *
 * Declared here rather than imported from `audit` so that the rule below owes
 * that module nothing: the trail could become a service on another machine and
 * this file would not change. The use case does the one translation.
 */
export interface TrailEntry {
  id: string;
  type: string;
  actorId: string | null;
  targetUserId: string | null;
  detail: string | null;
  createdAt: Date;
}

export interface SignIn {
  id: string;
  userId: string;
  ipAddress: string | null;
  at: Date;
}

/**
 * How far back the dashboard's timeline reaches.
 *
 * The trail grows without bound, so an unbounded read would eventually mean
 * loading a year of it to show the last five changes. A depth belongs here
 * rather than in the query string because it bounds the work, not the page.
 */
export const TIMELINE_DEPTH = 200;

/** How far apart a session and the trail's record of its sign-in can be. */
const SAME_SIGN_IN_MS = 10_000;

/**
 * Who did something nobody signed in to do. A null actor is either a system of
 * record acting — which always names itself in the detail — or a job whose
 * events no one else records, or an operator whose account was since deleted,
 * which the foreign key also nulls.
 */
const SYSTEM_ACTORS = ["Frappe HR"] as const;
const SYSTEM_EVENTS = new Map([
  ["netbird.account.linked", "NetBird sync"],
  ["netbird.user.updated", "NetBird sync"],
]);

const unattributed = ({ detail, type }: TrailEntry): string =>
  SYSTEM_EVENTS.get(type) ??
  SYSTEM_ACTORS.find((system) => detail?.includes(system)) ??
  "Deleted operator";

/**
 * The audit trail as a list, newest first as it was read.
 *
 * Every sign-in is on the trail, so the sessions add only the address a live
 * one came from. They are not listed themselves: each would say its sign-in a
 * second time, and changing a password or enrolling a second factor opens a
 * session that nobody signed in to.
 *
 * Addresses are resolved here rather than joined in SQL because an event
 * outlives the person it names: a deleted actor has to read as something, and
 * "Deleted operator" is more use than a dangling id.
 */
export const timeline = (
  events: readonly TrailEntry[],
  signIns: readonly SignIn[],
  people: readonly Person[],
): TimelineEntry[] => {
  const emailOf = new Map(people.map((person) => [person.id, person.email]));

  // The nearest session, not the first: two sign-ins seconds apart each keep
  // their own address.
  const signInAddress = (event: TrailEntry): string | null => {
    if (!event.type.startsWith("user.signed-in")) return null;
    const gap = ({ at }: SignIn) =>
      Math.abs(at.getTime() - event.createdAt.getTime());
    const [nearest] = signIns
      .filter(
        (signIn) =>
          signIn.userId === event.actorId && gap(signIn) <= SAME_SIGN_IN_MS,
      )
      .sort((first, second) => gap(first) - gap(second));
    return nearest?.ipAddress ?? null;
  };

  return events.map((event) => ({
    actor: (event.actorId && emailOf.get(event.actorId)) ?? unattributed(event),
    at: event.createdAt,
    detail: event.detail ?? signInAddress(event),
    id: event.id,
    target:
      (event.targetUserId && emailOf.get(event.targetUserId)) ??
      event.detail ??
      null,
    type: event.type,
  }));
};
