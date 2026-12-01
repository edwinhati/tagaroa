import { expect, test } from "bun:test";

import { AuditEvent } from "./audit-event.entity";

test("refuses an event without a type, whitespace included", () => {
  expect(() => AuditEvent.record({ actorId: null, type: "" })).toThrow(
    "An audit event needs a type",
  );
  expect(() => AuditEvent.record({ actorId: "a", type: " \t\n" })).toThrow(
    "An audit event needs a type",
  );
});

test("leaves the optional facts null and gives each event its own id", () => {
  const first = AuditEvent.record({ actorId: null, type: "system.act" });
  const second = AuditEvent.record({ actorId: null, type: "system.act" });
  expect(first.targetUserId).toBeNull();
  expect(first.detail).toBeNull();
  expect(first.createdAt).toBeNull();
  expect(first.id).not.toBe(second.id);
});

test("keeps the type trimmed, so a search for it finds the row", () => {
  expect(AuditEvent.record({ actorId: null, type: " system.act\n" }).type).toBe(
    "system.act",
  );
});
