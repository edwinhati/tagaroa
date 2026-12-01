import { describe, expect, test } from "bun:test";

import { ConflictException, NotFoundException } from "@nestjs/common";
import type { TemplateStatus } from "@repo/contracts/notifications";

import type { AuditTrail } from "../../../audit/application/audit.facade";
import { Template } from "../../domain/entities/template.entity";
import type { NotificationUnitOfWork } from "../../domain/repositories/notification.unit-of-work";
import type { TemplateRepository } from "../../domain/repositories/template.repository";
import {
  EditTemplateUseCase,
  ListTemplatesUseCase,
  PublishTemplateUseCase,
} from "./manage-templates.use-cases";

const template = (
  id: string,
  key: string,
  version: number,
  updatedAt: string,
  status: TemplateStatus = "draft",
) =>
  Template.restore({
    body: "Hello",
    channel: "email",
    id,
    key,
    locale: "en",
    secrets: [],
    status,
    subject: "Hi",
    updatedAt: new Date(updatedAt),
    variables: [],
    version,
  });

// listAll's own order: key, then newest version.
const listed = [
  template("a2", "account.a", 2, "2026-03-01T00:00:00Z"),
  template("a1", "account.a", 1, "2026-01-01T00:00:00Z"),
  template("b1", "account.b", 1, "2026-02-01T00:00:00Z"),
];

const ids = async (query: Record<string, string>) =>
  (
    await new ListTemplatesUseCase({
      listAll: async () => listed,
    } as unknown as TemplateRepository).execute(
      query,
      "/api/notifications/templates",
    )
  ).data.map((row) => row.id);

test("templates keep the repository's order when no sort is asked for", async () => {
  expect(await ids({})).toEqual(["a2", "a1", "b1"]);
});

test("templates are listed in the sort the request asks for", async () => {
  expect(await ids({ sort: "-updatedAt" })).toEqual(["a2", "b1", "a1"]);
  expect(await ids({ sort: "updatedAt" })).toEqual(["a1", "b1", "a2"]);
  expect(await ids({ sort: "-key,version" })).toEqual(["b1", "a1", "a2"]);
});

test("a sort applies before paging, so page two is the sort's second page", async () => {
  expect(await ids({ limit: "1", page: "2", sort: "updatedAt" })).toEqual([
    "b1",
  ]);
});

/**
 * `discarded`: the draft is gone by the time `publish` writes, as after a
 * concurrent discard. `raced`: another draft of the wording was published
 * meanwhile, so the write meets the one-published-row index.
 */
const publish = async (
  status: TemplateStatus,
  discarded = false,
  raced = false,
) => {
  const writes: string[] = [];
  const audited: string[] = [];
  const templates = {
    archivePublished: async () => {
      writes.push("archive");
    },
    findById: async (id: string) =>
      template(id, "account.a", 1, "2026-01-01T00:00:00Z", status),
    publish: async (id: string) => {
      writes.push(`publish ${id}`);
      if (raced)
        throw new Error("update failed", { cause: { errno: "23505" } });
      return !discarded;
    },
  } as unknown as TemplateRepository;
  const unitOfWork = {
    transaction: (work) => work({ templates } as never),
  } as NotificationUnitOfWork;
  const audit = {
    record: async ({ type }: { type: string }) => {
      audited.push(type);
    },
  } as unknown as AuditTrail;
  const outcome = await new PublishTemplateUseCase(unitOfWork, audit)
    .execute("t1", "operator")
    .then(
      () => "published",
      (error: unknown) => error,
    );
  return { audited, outcome, writes };
};

test("publishing a draft retires the live version and promotes the draft", async () => {
  expect(await publish("draft")).toEqual({
    audited: ["notification.template.published"],
    outcome: "published",
    writes: ["archive", "publish t1"],
  });
});

test("an archived or published version cannot be published over the live one", async () => {
  for (const status of ["archived", "published"] as const) {
    const { audited, outcome, writes } = await publish(status);
    expect(outcome).toBeInstanceOf(NotFoundException);
    expect(writes).toEqual([]);
    expect(audited).toEqual([]);
  }
});

test("a draft discarded before the write is refused, so the transaction undoes the archive", async () => {
  const { audited, outcome } = await publish("draft", true);
  // Thrown inside the unit of work, so its archive rolls back with it.
  expect(outcome).toBeInstanceOf(NotFoundException);
  expect(audited).toEqual([]);
});

test("a draft published while another version of its wording is being published is a conflict", async () => {
  const { audited, outcome } = await publish("draft", false, true);
  expect(outcome).toBeInstanceOf(ConflictException);
  expect(audited).toEqual([]);
});

test("an edit that moves a draft onto a version its new wording already has is a conflict", async () => {
  const audited: string[] = [];
  const templates = {
    updateDraft: async () => {
      throw new Error("insert failed", { cause: { errno: "23505" } });
    },
  } as unknown as TemplateRepository;
  const audit = {
    record: async ({ type }: { type: string }) => {
      audited.push(type);
    },
  } as unknown as AuditTrail;

  const outcome = await new EditTemplateUseCase(templates, audit)
    .execute(
      "t1",
      {
        body: "Hello",
        channel: "email",
        key: "account.b",
        locale: "en",
        secrets: [],
        subject: "Hi",
        variables: [],
      },
      new Date("2026-01-01T00:00:00Z"),
      "operator",
    )
    .catch((error: unknown) => error);

  expect(outcome).toBeInstanceOf(ConflictException);
  expect(audited).toEqual([]);
});

describe("EditTemplateUseCase", () => {
  const edit = async (
    updated: boolean,
    current: ReturnType<typeof template> | undefined,
  ) => {
    const audited: { detail?: string | null; type: string }[] = [];
    const templates = {
      findById: async () => current,
      updateDraft: async () => updated,
    } as unknown as TemplateRepository;
    const audit = {
      record: async ({
        detail,
        type,
      }: {
        detail?: string | null;
        type: string;
      }) => {
        audited.push({ detail, type });
      },
    } as unknown as AuditTrail;
    const outcome = await new EditTemplateUseCase(templates, audit)
      .execute(
        "t1",
        {
          body: "Hello",
          channel: "email",
          key: "account.a",
          locale: "en",
          secrets: [],
          subject: "Hi",
          variables: [],
        },
        new Date("2026-01-01T00:00:00Z"),
        "operator",
      )
      .then(
        () => "edited",
        (error: unknown) => error,
      );
    return { audited, outcome };
  };

  test("a saved edit records which version changed", async () => {
    expect(
      await edit(true, template("t1", "account.a", 3, "2026-01-02T00:00:00Z")),
    ).toEqual({
      audited: [
        {
          detail: "account.a:email:en:v3",
          type: "notification.template.edited",
        },
      ],
      outcome: "edited",
    });
  });

  test("a draft saved in another editor since it was read is a 409, unaudited", async () => {
    const { audited, outcome } = await edit(
      false,
      template("t1", "account.a", 3, "2026-01-02T00:00:00Z"),
    );
    expect(outcome).toBeInstanceOf(ConflictException);
    expect(audited).toEqual([]);
  });

  test("a missing, published or archived version is a 404, unaudited", async () => {
    for (const current of [
      undefined,
      template("t1", "account.a", 3, "2026-01-02T00:00:00Z", "published"),
      template("t1", "account.a", 3, "2026-01-02T00:00:00Z", "archived"),
    ]) {
      const { audited, outcome } = await edit(false, current);
      expect(outcome).toBeInstanceOf(NotFoundException);
      expect(audited).toEqual([]);
    }
  });
});
