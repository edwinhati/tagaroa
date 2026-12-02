import { afterEach, describe, expect, spyOn, test } from "bun:test";

import { CORE_URL } from "@repo/shell/urls";

import { AdminApiError } from "./api";
import {
  activeFirst,
  archiveBusinessRole,
  bindTeamDomain,
  type BusinessAssignment,
  endEmergencyAccess,
  recordBusinessAccessReview,
  type ReviewSubject,
  revokeBusinessAssignment,
} from "./business-access";

/** Answers every fetch with `response` and records what was asked. */
function stubFetch(response: Response) {
  return spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(async () => response, {
      preconnect: globalThis.fetch.preconnect,
    }),
  );
}

let fetcher: ReturnType<typeof stubFetch> | undefined;
afterEach(() => fetcher?.mockRestore());

/** The one request the call made: where, how, and what it carried. */
const sent = () => {
  const [url, init] = fetcher!.mock.calls[0] as [string, RequestInit];
  return {
    body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
    method: init.method,
    url,
  };
};

describe("recordBusinessAccessReview", () => {
  const subject: ReviewSubject = {
    detail: "Finance reviewer",
    eligible: true,
    grantedBy: "admin-1",
    id: "assignment-1",
    kind: "assignment",
    label: "Ada Lovelace",
    organizationId: "subsidiary-1",
    review: null,
    snapshot: "fingerprint-3",
    teamId: null,
    userId: "user-1",
  };

  test("posts to the subject's own review address with the snapshot it reviewed", async () => {
    fetcher = stubFetch(Response.json({ data: { recorded: true } }));

    await recordBusinessAccessReview({
      decision: "confirmed",
      note: "Still on the finance team.",
      subject,
    });

    // The snapshot is what the server compares against current access, so a
    // review of something that changed since it was read is refused.
    expect(sent()).toEqual({
      body: {
        decision: "confirmed",
        note: "Still on the finance team.",
        snapshot: "fingerprint-3",
      },
      method: "POST",
      url: `${CORE_URL}/api/access-control/reviews/assignment/assignment-1`,
    });
  });

  test("a refused review says the server's words", async () => {
    fetcher = stubFetch(
      Response.json(
        { code: "REVIEW_STALE", message: "Access changed since you read it." },
        { status: 409 },
      ),
    );

    const failure = await recordBusinessAccessReview({
      decision: "flagged",
      note: "",
      subject,
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AdminApiError);
    expect(failure).toMatchObject({
      code: "REVIEW_STALE",
      message: "Access changed since you read it.",
      status: 409,
    });
  });
});

describe("bindTeamDomain", () => {
  test("puts the domain on the team", async () => {
    fetcher = stubFetch(Response.json({ data: null }));

    await bindTeamDomain("team-7", "engineering");

    expect(sent()).toEqual({
      body: { domainSlug: "engineering" },
      method: "PUT",
      url: `${CORE_URL}/api/access-control/teams/team-7/domain`,
    });
  });
});

describe("ending access", () => {
  test.each([
    [
      "archiveBusinessRole",
      () => archiveBusinessRole("role-1"),
      "/api/access-control/roles/role-1",
    ],
    [
      "revokeBusinessAssignment",
      () => revokeBusinessAssignment("assignment-1"),
      "/api/access-control/assignments/assignment-1",
    ],
    [
      "endEmergencyAccess",
      () => endEmergencyAccess("elevation-1"),
      "/api/access-control/break-glass/elevation-1",
    ],
  ])("%s sends a DELETE with no body", async (_, call, path) => {
    // A 204 has no body to read; the call must still resolve.
    fetcher = stubFetch(new Response(null, { status: 204 }));

    await call();

    expect(sent()).toEqual({
      body: undefined,
      method: "DELETE",
      url: `${CORE_URL}${path}`,
    });
  });
});

test("a person's current access comes before the access they have lost", () => {
  const rows = [
    ["old-1", false],
    ["now-1", true],
    ["old-2", false],
    ["now-2", true],
  ].map(([id, active]) => ({ active, id }) as BusinessAssignment);
  expect(activeFirst(rows).map((row) => row.id)).toEqual([
    "now-1",
    "now-2",
    "old-1",
    "old-2",
  ]);
  expect(rows[0]?.id).toBe("old-1");
});
