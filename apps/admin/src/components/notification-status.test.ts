import { expect, test } from "bun:test";

import {
  MESSAGE_STATUSES,
  NOTIFICATION_CHANNELS,
  SUPPRESSION_REASONS,
} from "@repo/contracts/notifications";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  ChannelName,
  channelLabel,
  exactTime,
  reasonLabel,
  statusLabel,
} from "./notification-status";

test("every message status has its own word, and pending reads as queued", () => {
  const labels = MESSAGE_STATUSES.map(statusLabel);
  expect(labels).toEqual([
    "Queued",
    "Sending",
    "Sent",
    "Delivered",
    "Failed",
    "Bounced",
    "Suppressed",
  ]);
});

test("every suppression reason has its own word", () => {
  expect(SUPPRESSION_REASONS.map(reasonLabel)).toEqual([
    "Bounced",
    "Complained",
    "Opted out",
    "Failed",
  ]);
});

test("channels keep their brand casing", () => {
  expect(NOTIFICATION_CHANNELS.map(channelLabel)).toEqual([
    "Email",
    "SMS",
    "WhatsApp",
  ]);
});

test("a value the console does not know is shown as it arrived", () => {
  expect(statusLabel("deferred")).toBe("deferred");
  expect(reasonLabel("spam-trap")).toBe("spam-trap");
  expect(channelLabel("telegram")).toBe("telegram");
});

test("a value named after an Object.prototype member is unknown, not a function", () => {
  for (const name of ["toString", "constructor", "hasOwnProperty"]) {
    expect(statusLabel(name)).toBe(name);
    expect(reasonLabel(name)).toBe(name);
    expect(channelLabel(name)).toBe(name);
    // An inherited function must not be rendered as the channel's icon.
    expect(
      renderToStaticMarkup(createElement(ChannelName, { channel: name })),
    ).toContain(name);
  }
});

test("a missing time is blank, and a string and a Date read the same", () => {
  const at = new Date("2026-11-27T12:00:00Z");
  expect(exactTime(null)).toBe("");
  expect(exactTime(at.toISOString())).toBe(at.toLocaleString());
  expect(exactTime(at)).toBe(at.toLocaleString());
});
