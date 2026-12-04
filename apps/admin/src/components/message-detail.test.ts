import { expect, test } from "bun:test";

import { MESSAGE_STATUSES } from "@repo/contracts/notifications";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { Message } from "../lib/notifications";
import { Timeline } from "./message-detail";

const timeline = (message: Partial<Message>) =>
  renderToStaticMarkup(
    createElement(Timeline, {
      message: {
        completedAt: null,
        createdAt: "2026-12-01T00:00:00.000Z",
        sentAt: null,
        ...message,
      } as Message,
    }),
  );

const steps = (status: Message["status"]) =>
  [
    ...timeline({ status }).matchAll(
      /<p class="text-\[13px\][^"]*">([^<]*)<\/p>/g,
    ),
  ].map((match) => match[1]);

test("every message's timeline has three different steps", () => {
  for (const status of MESSAGE_STATUSES)
    expect(new Set(steps(status)).size).toBe(3);
});

test("a message still on its way waits to be delivered, not queued again", () => {
  expect(steps("pending").at(-1)).toBe("Delivered");
  expect(steps("sending").at(-1)).toBe("Delivered");
  expect(steps("bounced").at(-1)).toBe("Bounced");
});

// The provider has it, and a receipt for "sent" also fills the finishing time.
test("a sent message waits for its receipt, and is not called delivered", () => {
  expect(steps("sent").at(-1)).toBe("Delivered");
  for (const completedAt of [null, "2026-12-01T00:00:02.000Z"]) {
    const markup = timeline({
      completedAt,
      sentAt: "2026-12-01T00:00:01.000Z",
      status: "sent",
    });
    expect(markup).not.toContain("time not recorded");
    expect(markup.match(/not yet/g)).toHaveLength(1);
  }
});

test("a message that ended without a time says so, never that it is waiting", () => {
  const markup = timeline({ status: "delivered" });
  expect(markup).toContain("time not recorded");
  expect(markup).not.toContain("not yet");
});
