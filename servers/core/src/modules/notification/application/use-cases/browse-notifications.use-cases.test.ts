import { afterEach, expect, setSystemTime, test } from "bun:test";

import { NotFoundException } from "@nestjs/common";

import type { AuditTrail } from "../../../audit/application/audit.facade";
import type { RecordEventInput } from "../../../audit/domain/entities/audit-event.entity";
import type { SuppressionRepository } from "../../domain/repositories/suppression.repository";
import type { DeliveryStatus } from "../../domain/services/channel-status.service";
import type { DeliveryTallies } from "../dto/notification.read-models";
import type { NotificationQuery } from "../ports/notification-query.port";
import {
  GetNotificationOverviewUseCase,
  LiftSuppressionUseCase,
} from "./browse-notifications.use-cases";

const zone = process.env.TZ;
afterEach(() => {
  setSystemTime();
  process.env.TZ = zone;
});

const delivery: DeliveryStatus = {
  channels: [
    { channel: "email", configured: true, provider: "Resend" },
    { channel: "sms", configured: false, provider: "Twilio" },
    { channel: "whatsapp", configured: false, provider: "Meta" },
  ],
  live: true,
};

const overview = (tallies: Partial<DeliveryTallies>) =>
  new GetNotificationOverviewUseCase(
    {
      tallies: async () => ({
        queued: [],
        recent: [],
        series: [],
        suppressed: [],
        ...tallies,
      }),
    } as unknown as NotificationQuery,
    delivery,
  ).execute({}, "/api/notifications/overview");

test("the series is fourteen UTC days ending today, with quiet days at zero", async () => {
  // At 23:30Z it is already 2 March in Jakarta; the chart still ends on the
  // UTC day, 1 March. Pinning the zone makes this hold on a UTC runner too.
  process.env.TZ = "Asia/Jakarta";
  setSystemTime(new Date("2026-03-01T23:30:00.000Z"));

  const { data } = await overview({
    series: [
      { day: "2026-02-16", failed: 1, sent: 2 },
      { day: "2026-03-01", failed: 0, sent: 5 },
      // Outside the window: never charted.
      { day: "2026-02-15", failed: 9, sent: 9 },
    ],
  });

  const days = data.series.data;
  expect(days).toHaveLength(14);
  expect(days[0]).toEqual({ day: "2026-02-16", failed: 1, sent: 2 });
  expect(days.at(-1)).toEqual({ day: "2026-03-01", failed: 0, sent: 5 });
  // Across the end of February without a gap or a repeat.
  expect(days.map((point) => point.day)).toContain("2026-02-28");
  expect(new Set(days.map((point) => point.day)).size).toBe(14);
  expect(days.find((point) => point.day === "2026-02-20")).toEqual({
    day: "2026-02-20",
    failed: 0,
    sent: 0,
  });
});

test("every channel is listed, an unused one at zero, and totals add them up", async () => {
  const { data } = await overview({
    queued: [{ channel: "sms", queued: 4 }],
    recent: [
      { channel: "email", delivered: 7, failed: 2, sent: 9 },
      { channel: "sms", delivered: 1, failed: 0, sent: 1 },
    ],
    suppressed: [{ channel: "email", suppressed: 3 }],
  });

  expect(data.live).toBe(true);
  expect(data.channels.data.map((channel) => channel.channel)).toEqual([
    "email",
    "sms",
    "whatsapp",
  ]);
  expect(data.channels.data[2]).toMatchObject({
    channel: "whatsapp",
    configured: false,
    delivered: 0,
    failed: 0,
    queued: 0,
    sent: 0,
    suppressed: 0,
  });
  expect(data.totals).toEqual({
    delivered: 8,
    failed: 2,
    queued: 4,
    sent: 10,
    suppressed: 3,
  });
});

const lifting = (
  lifted: Awaited<ReturnType<SuppressionRepository["lift"]>>,
) => {
  const recorded: RecordEventInput[] = [];
  const lift = new LiftSuppressionUseCase(
    { lift: async () => lifted } as unknown as SuppressionRepository,
    {
      record: async (event: RecordEventInput) => {
        recorded.push(event);
      },
    } as unknown as AuditTrail,
  );
  return { lift, recorded };
};

test("lifting a suppression records the channel and id, never the destination", async () => {
  const { lift, recorded } = lifting("sms");

  await lift.execute("suppression-1", "admin-1");

  expect(recorded).toEqual([
    {
      actorId: "admin-1",
      detail: "sms:suppression-1",
      type: "notification.suppression.removed",
    },
  ]);
});

test("lifting a suppression that is not there refuses and records nothing", async () => {
  const { lift, recorded } = lifting(undefined);

  await expect(lift.execute("missing", "admin-1")).rejects.toBeInstanceOf(
    NotFoundException,
  );
  expect(recorded).toEqual([]);
});
