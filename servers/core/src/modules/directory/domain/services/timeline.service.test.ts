import { describe, expect, test } from "bun:test";

import { NOW, person } from "../entities/person.fixture";
import { timeline } from "./timeline.service";

describe("timeline", () => {
  const people = [person(), person({ email: "grace@example.com", id: "u2" })];

  const signedIn = {
    actorId: "u2",
    createdAt: new Date("2026-03-12T08:00:00.000Z"),
    detail: null,
    id: "e1",
    targetUserId: "u2",
    type: "user.signed-in",
  };
  const session = (at: string, ipAddress: string, userId = "u2") => ({
    at: new Date(at),
    id: `s-${at}`,
    ipAddress,
    userId,
  });

  test("a sign-in is listed once, with the address its session came from", () => {
    expect(
      timeline(
        [signedIn],
        [session("2026-03-12T07:59:59.900Z", "10.0.0.1")],
        people,
      ),
    ).toEqual([
      {
        actor: "grace@example.com",
        at: signedIn.createdAt,
        detail: "10.0.0.1",
        id: "e1",
        target: "grace@example.com",
        type: "user.signed-in",
      },
    ]);
  });

  test("a session nobody signed in to is not a sign-in", () => {
    // A password change and a second factor's enrolment replace the session.
    const entries = timeline(
      [signedIn],
      [session("2026-03-12T08:05:00.000Z", "10.0.0.1")],
      people,
    );
    expect(entries).toMatchObject([{ detail: null, id: "e1" }]);
  });

  test("an address is never taken from someone else's session or another act", () => {
    const at = "2026-03-12T08:00:00.000Z";
    expect(
      timeline(
        [signedIn, { ...signedIn, id: "e2", type: "user.profile.updated" }],
        [session(at, "10.0.0.9", "u1"), session(at, "10.0.0.1")],
        people,
      ).map(({ detail }) => detail),
    ).toEqual(["10.0.0.1", null]);
  });

  test("two sign-ins seconds apart keep their own addresses", () => {
    const second = {
      ...signedIn,
      createdAt: new Date("2026-03-12T08:00:05.000Z"),
      id: "e2",
    };
    expect(
      timeline(
        [second, signedIn],
        [
          session("2026-03-12T08:00:04.990Z", "10.0.0.2"),
          session("2026-03-12T07:59:59.990Z", "10.0.0.1"),
        ],
        people,
      ).map(({ detail }) => detail),
    ).toEqual(["10.0.0.2", "10.0.0.1"]);
  });

  test("an event outlives the people it names", () => {
    const [entry] = timeline(
      [
        {
          actorId: "gone",
          createdAt: NOW,
          detail: "also-gone",
          id: "e1",
          targetUserId: "gone-too",
          type: "user.deleted",
        },
      ],
      [],
      people,
    );
    expect(entry).toMatchObject({
      actor: "Deleted operator",
      // Falls back to the detail, which is where a deleted target's id is kept.
      target: "also-gone",
    });
  });

  test("an act by HR is attributed to HR, not to a deleted operator", () => {
    const [issued, removed] = timeline(
      [
        {
          actorId: null,
          createdAt: NOW,
          detail: "grace@example.com from Frappe HR HR-EMP-00001",
          id: "e1",
          targetUserId: "u2",
          type: "user.created",
        },
        {
          actorId: null,
          createdAt: new Date(NOW.getTime() - 1),
          detail: "Former operator's grant",
          id: "e2",
          targetUserId: "u2",
          type: "user.role.updated",
        },
      ],
      [],
      people,
    );
    expect(issued).toMatchObject({ actor: "Frappe HR" });
    expect(removed).toMatchObject({ actor: "Deleted operator" });
  });

  test("the NetBird sync's own acts are the sync's, an operator's are not", () => {
    const actorOf = (type: string) =>
      timeline(
        [
          {
            actorId: null,
            createdAt: NOW,
            detail: "+Engineering VPN (via unit eng)",
            id: "e1",
            targetUserId: "u2",
            type,
          },
        ],
        [],
        people,
      )[0]!.actor;
    expect(actorOf("netbird.account.linked")).toBe("NetBird sync");
    expect(actorOf("netbird.user.updated")).toBe("NetBird sync");
    // A person chose these groups; only their account is gone.
    expect(actorOf("netbird.groups.assigned")).toBe("Deleted operator");
  });

  test("an event naming nobody and saying nothing has no target", () => {
    const [entry] = timeline(
      [
        {
          actorId: null,
          createdAt: NOW,
          detail: null,
          id: "e1",
          targetUserId: null,
          type: "subsidiary.created",
        },
      ],
      [],
      people,
    );
    expect(entry).toMatchObject({ actor: "Deleted operator", target: null });
  });
});
