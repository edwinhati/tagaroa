import type { SignIn } from "../services/timeline.service";

export const SESSION_REPOSITORY = Symbol("SESSION_REPOSITORY");

export interface PersonActivity {
  userId: string;
  activeSessions: number;
  lastActiveAt: Date | null;
}

/** Who is signed in now, and who has signed in at all. */
export interface SessionRepository {
  /** Sessions not yet expired at `now`, tallied per person. */
  activityAt(now: Date): Promise<PersonActivity[]>;
  /**
   * The newest `limit` sessions, newest first: where the timeline finds the
   * address a sign-in came from.
   */
  listSignIns(limit: number): Promise<SignIn[]>;
}
