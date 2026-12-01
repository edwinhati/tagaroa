import { expect, test } from "bun:test";

import { adminContextTitle, adminGroupKey, adminGroups } from "./admin-nav";

test("each section's routes open its own context nav", () => {
  expect(adminGroupKey("/notifications")).toBe("notifications");
  expect(adminGroupKey("/notifications/delivery")).toBe("notifications");
  expect(adminGroupKey("/subsidiaries")).toBe("subsidiaries");
  expect(adminGroupKey("/subsidiaries/org-1")).toBe("subsidiaries");
  expect(adminGroupKey("/identity-access/people/user-1")).toBe("identity");
});

test("the root and unknown paths fall back to identity", () => {
  expect(adminGroupKey("/")).toBe("identity");
  expect(adminGroupKey("/somewhere-else")).toBe("identity");
});

test("every group's landing route belongs to that group", () => {
  for (const group of adminGroups) {
    expect(adminGroupKey(group.to)).toBe(group.key);
  }
});

test("the context title names the group, and identity is the fallback", () => {
  expect(adminContextTitle("notifications")).toBe("Notifications");
  expect(adminContextTitle("subsidiaries")).toBe("Subsidiaries");
  expect(adminContextTitle("identity")).toBe("Identity & access");
  expect(adminContextTitle("unknown")).toBe("Identity & access");
});
