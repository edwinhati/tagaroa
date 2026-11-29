import { beforeEach, expect, mock, test } from "bun:test";
import { createHmac } from "node:crypto";

import { BadRequestException, UnauthorizedException } from "@nestjs/common";

import type { SyncEmployeeUseCase } from "../application/use-cases/sync-employee.use-case";
import type { HrOptions } from "../infrastructure/config/hr.options";
import { HrWebhookController } from "./hr-webhook.controller";

const SECRET = "frappe-webhook-secret-at-least-32-chars";
const options: HrOptions = {
  apiKey: "key",
  apiSecret: "secret",
  url: "https://hr.tagaroa.example",
  webhookSecret: SECRET,
};

const execute = mock(async () => ({ kind: "none" as const }));
const sync = { execute } as unknown as SyncEmployeeUseCase;

beforeEach(() => execute.mockClear());

type Request = Parameters<HrWebhookController["frappe"]>[0];
const request = (
  body: unknown,
  signature: string | undefined,
  raw: string | null = JSON.stringify(body),
) =>
  ({
    body,
    headers:
      signature === undefined
        ? {}
        : { "x-frappe-webhook-signature": signature },
    rawBody: raw === null ? undefined : Buffer.from(raw),
  }) as unknown as Request;

const sign = (raw: string, secret = SECRET) =>
  createHmac("sha256", secret).update(raw).digest("base64");

const signed = (body: unknown) => request(body, sign(JSON.stringify(body)));

test("a signed webhook syncs the employee it names", async () => {
  // Spaced and reordered, so the check must use the bytes Frappe sent, not a re-serialised body.
  const raw = '{ "status": "Active", "name": "HR-EMP-00001" }';
  await new HrWebhookController(sync, options).frappe(
    request(JSON.parse(raw), sign(raw), raw),
  );
  expect(execute.mock.calls).toEqual([["HR-EMP-00001"] as never]);
});

test("an unconfigured module refuses even a correctly signed webhook", async () => {
  const controller = new HrWebhookController(sync, null);
  await expect(controller.frappe(signed({ name: "HR-EMP-1" }))).rejects.toThrow(
    UnauthorizedException,
  );
  expect(execute).not.toHaveBeenCalled();
});

test("a missing, wrong or foreign signature is refused before anything is synced", async () => {
  const controller = new HrWebhookController(sync, options);
  const body = { name: "HR-EMP-00001" };
  const raw = JSON.stringify(body);
  for (const candidate of [
    request(body, undefined),
    request(body, ""),
    request(body, sign(raw, "another-secret-that-is-32-characters!")),
    // Signed over different bytes than were sent.
    request(body, sign(`${raw} `)),
    // No raw body kept: there is nothing the signature can be checked against.
    request(body, sign(raw), null),
  ]) {
    await expect(controller.frappe(candidate)).rejects.toThrow(
      UnauthorizedException,
    );
  }
  expect(execute).not.toHaveBeenCalled();
});

test("a signed body that names no employee is a 400, not a sync", async () => {
  const controller = new HrWebhookController(sync, options);
  for (const body of [{}, { name: "" }, { name: 7 }]) {
    await expect(controller.frappe(signed(body))).rejects.toThrow(
      BadRequestException,
    );
  }
  expect(execute).not.toHaveBeenCalled();
});
