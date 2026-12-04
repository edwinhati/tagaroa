import { describe, expect, spyOn, test } from "bun:test";

import { Logger } from "@nestjs/common";
import { type PositionRecord } from "@repo/contracts/directory";

import { type AuditTrail } from "../../audit/application/audit.facade";
import { person } from "../domain/entities/person.fixture";
import { type PersonRepository } from "../domain/repositories/person.repository";
import { type PositionRepository } from "../domain/repositories/position.repository";
import { type SubsidiaryRepository } from "../domain/repositories/subsidiary.repository";
import { PositionSourceFacade } from "./position-source.facade";
import { ManagePositionUseCase } from "./use-cases/manage-position.use-case";

const ORG = "subsidiary-1";

/** Positions upserted per person and scope, as the table's unique index does. */
const store = (initial: PositionRecord[] = []) => {
  const rows = [...initial];
  const repository: PositionRepository = {
    list: async () => rows,
    listForUser: async (userId) => rows.filter((row) => row.userId === userId),
    remove: async () => false,
    save: async (input) => {
      const row = {
        id: input.id,
        managerUserId: input.managerUserId,
        organizationId: input.organizationId,
        title: input.title,
        updatedAt: new Date("2026-12-04T00:00:00.000Z"),
        updatedBy: input.actorId,
        userId: input.userId,
      };
      const at = rows.findIndex(
        (one) =>
          one.userId === input.userId &&
          one.organizationId === input.organizationId,
      );
      if (at >= 0) rows[at] = row;
      else rows.push(row);
      return row;
    },
  };
  return { repository, rows };
};

const setup = ({
  initial = [] as PositionRecord[],
  members = ["ada", "grace"],
} = {}) => {
  const { repository, rows } = store(initial);
  const events: Parameters<AuditTrail["record"]>[0][] = [];
  const people = {
    listAll: async () => [
      person({ id: "ada", name: "Ada" }),
      person({ id: "grace", name: "Grace" }),
      person({ id: "linus", name: "Linus" }),
    ],
  } as unknown as PersonRepository;
  const subsidiaries = {
    memberIdsBySubsidiary: async () => new Map([[ORG, members]]),
  } as unknown as SubsidiaryRepository;
  const trail: AuditTrail = {
    record: async (event) => void events.push(event),
    recent: async () => [],
  };
  const facade = new PositionSourceFacade(
    repository,
    new ManagePositionUseCase(repository, people, subsidiaries, trail),
  );
  return { events, facade, rows };
};

const fromHr = {
  managerUserId: "grace",
  organizationId: ORG,
  source: "Frappe HR HR-EMP-00001",
  title: "Platform Engineer",
  userId: "ada",
};

describe("PositionSourceFacade", () => {
  test("sets the position with no actor, naming its source on the trail", async () => {
    const { events, facade, rows } = setup();

    expect(await facade.set(fromHr)).toBe(true);

    expect(rows).toMatchObject([
      { managerUserId: "grace", title: "Platform Engineer", updatedBy: null },
    ]);
    expect(events).toEqual([
      {
        actorId: null,
        detail: "subsidiary-1: Platform Engineer from Frappe HR HR-EMP-00001",
        targetUserId: "ada",
        type: "directory.position.updated",
      },
    ]);
  });

  test("a position already so is neither written nor audited again", async () => {
    const { events, facade } = setup();
    await facade.set(fromHr);

    expect(await facade.set(fromHr)).toBe(false);
    expect(events).toHaveLength(1);
  });

  test("differs says whether a set would change the title or manager, and writes nothing", async () => {
    const { events, facade, rows } = setup();

    expect(await facade.differs(fromHr)).toBe(true);
    expect(rows).toEqual([]);
    await facade.set(fromHr);
    expect(await facade.differs(fromHr)).toBe(false);
    expect(await facade.differs({ ...fromHr, title: "Staff Engineer" })).toBe(
      true,
    );
    expect(await facade.differs({ ...fromHr, managerUserId: null })).toBe(true);
    expect(events).toHaveLength(1);
  });

  test("replaces what an administrator set", async () => {
    const { facade, rows } = setup({
      initial: [
        {
          id: "p1",
          managerUserId: null,
          organizationId: ORG,
          title: "Engineer",
          updatedAt: new Date(),
          updatedBy: "operator",
          userId: "ada",
        },
      ],
    });

    expect(await facade.set(fromHr)).toBe(true);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: "Platform Engineer" });
  });

  test("a manager the rules refuse is left out, never the title", async () => {
    // Linus is not a member of the subsidiary.
    const { facade, rows } = setup();

    expect(await facade.set({ ...fromHr, managerUserId: "linus" })).toBe(true);
    expect(rows[0]).toMatchObject({
      managerUserId: null,
      title: "Platform Engineer",
    });
  });

  test("someone no longer in the subsidiary is skipped and logged, not thrown", async () => {
    const { events, facade, rows } = setup({ members: ["grace"] });
    const log = spyOn(Logger.prototype, "log").mockImplementation(() => {});

    try {
      expect(await facade.set(fromHr)).toBe(false);
      expect(rows).toEqual([]);
      expect(events).toEqual([]);
      expect(log).toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});
