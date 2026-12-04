import { expect, test } from "bun:test";

import { AuditEvent } from "../../../domain/entities/audit-event.entity";
import { auditEventMapper } from "./audit-event.mapper";

test("a new event leaves its time to the database", () => {
  const event = AuditEvent.record({
    actorId: "operator",
    detail: "unit-1",
    targetUserId: "person",
    type: "user.team.added",
  });

  expect(auditEventMapper.toPersistence(event)).toEqual({
    actorId: "operator",
    detail: "unit-1",
    id: event.id,
    targetUserId: "person",
    type: "user.team.added",
  });
  expect(
    auditEventMapper.toPersistence(
      AuditEvent.record({ actorId: null, type: "team.created" }),
    ),
  ).toMatchObject({ actorId: null, detail: null, targetUserId: null });
});

test("a row reads back as the event that was written", () => {
  const row = {
    actorId: null,
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
    detail: "unit-1",
    id: "event-1",
    targetUserId: null,
    type: "team.created",
  };
  const event = auditEventMapper.toDomain(row);

  expect(event.createdAt).toEqual(row.createdAt);
  const { createdAt: _, ...written } = row;
  expect(auditEventMapper.toPersistence(event)).toEqual(written);
});
