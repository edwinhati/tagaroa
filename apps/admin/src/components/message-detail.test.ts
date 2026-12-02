import { expect, test } from "bun:test";

import { MESSAGE_STATUSES } from "@repo/contracts/notifications";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { Message } from "../lib/notifications";
import { Timeline } from "./message-detail";

const steps = (status: Message["status"]) =>
  [
    ...renderToStaticMarkup(
      createElement(Timeline, {
        message: {
          completedAt: null,
          createdAt: "2026-12-01T00:00:00.000Z",
          sentAt: null,
          status,
        } as Message,
      }),
    ).matchAll(/<p class="text-\[13px\][^"]*">([^<]*)<\/p>/g),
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
