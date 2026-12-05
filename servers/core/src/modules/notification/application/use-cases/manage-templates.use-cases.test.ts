import { describe, expect, test } from "bun:test";

import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import type { TemplateStatus } from "@repo/contracts/notifications";

import type { AuditTrail } from "../../../audit/application/audit.facade";
import { Template } from "../../domain/entities/template.entity";
import type { NotificationUnitOfWork } from "../../domain/repositories/notification.unit-of-work";
import type { TemplateRepository } from "../../domain/repositories/template.repository";
import {
  CreateTemplateUseCase,
  DeleteTemplateUseCase,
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

test("templates filter by channel and status, and search key and subject case-blind", async () => {
  const rows = [
    template("a2", "account.a", 2, "2026-03-01T00:00:00Z", "published"),
    template("a1", "account.a", 1, "2026-01-01T00:00:00Z", "archived"),
    Template.restore({
      body: "welcome_v1",
      channel: "whatsapp",
      id: "w1",
      key: "account.welcome",
      locale: "en",
      secrets: [],
      status: "draft",
      subject: null,
      updatedAt: new Date("2026-02-01T00:00:00Z"),
      variables: [],
      version: 1,
    }),
  ];
  const list = new ListTemplatesUseCase({
    listAll: async () => rows,
  } as unknown as TemplateRepository);
  const ids = async (query: Record<string, string | string[]>) =>
    (await list.execute(query, "/api/notifications/templates")).data.map(
      (row) => row.id,
    );

  expect(await ids({ channel: "whatsapp" })).toEqual(["w1"]);
  expect(await ids({ status: ["published", "draft"] })).toEqual(["a2", "w1"]);
  expect(await ids({ channel: "email", status: "archived" })).toEqual(["a1"]);
  // The subject is searched beside the key; a WhatsApp row has none.
  expect(await ids({ q: "HI" })).toEqual(["a2", "a1"]);
  expect(await ids({ q: "WELCOME" })).toEqual(["w1"]);
  expect(await ids({ q: "nothing" })).toEqual([]);
  await expect(ids({ status: "live" })).rejects.toBeInstanceOf(
    BadRequestException,
  );
});

test("a sort applies before paging, so page two is the sort's second page", async () => {
  expect(await ids({ limit: "1", page: "2", sort: "updatedAt" })).toEqual([
    "b1",
  ]);
});

/**
 * `discarded`: the draft is gone by the time `publish` writes, as after a
 * concurrent discard. `raced`: another draft of the wording was published
 * meanwhile, so the write meets the one-published-row index. `moved`: an edit
 * changed the draft's key after it was read, so it is no longer the wording
 * whose live version was just archived.
 */
const publish = async (
  status: TemplateStatus,
  discarded = false,
  raced = false,
  moved = false,
) => {
  const writes: string[] = [];
  const audited: string[] = [];
  let reads = 0;
  const templates = {
    archivePublished: async (key: string) => {
      writes.push(`archive ${key}`);
    },
    findById: async (id: string) =>
      discarded && reads++ > 0
        ? undefined
        : template(
            id,
            moved && reads++ > 0 ? "account.b" : "account.a",
            1,
            "2026-01-01T00:00:00Z",
            status,
          ),
    publish: async (draft: Template) => {
      writes.push(`publish ${draft.id} as ${draft.key}`);
      if (raced)
        throw new Error("update failed", { cause: { errno: "23505" } });
      return !discarded && !moved;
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
    writes: ["archive account.a", "publish t1 as account.a"],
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

test("a draft edited onto another wording before the write is a conflict, so the archive is undone", async () => {
  const { audited, outcome, writes } = await publish(
    "draft",
    false,
    false,
    true,
  );
  // The write names the wording it archived, so it cannot promote the draft
  // under the key the edit moved it to and leave account.a with no live wording.
  expect(writes).toEqual(["archive account.a", "publish t1 as account.a"]);
  expect(outcome).toBeInstanceOf(ConflictException);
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

describe("listing filters", () => {
  const sms = Template.restore({
    body: "Your code",
    channel: "sms",
    id: "s1",
    key: "account.code",
    locale: "en",
    secrets: [],
    status: "published",
    subject: null,
    updatedAt: new Date("2026-04-01T00:00:00Z"),
    variables: [],
    version: 1,
  });
  const welcome = Template.restore({
    ...sms.wording,
    channel: "email",
    id: "e1",
    key: "account.issued",
    locale: "en",
    status: "draft",
    subject: "Welcome to Tagaroa",
    updatedAt: new Date("2026-05-01T00:00:00Z"),
    version: 1,
  });
  const filtered = async (query: Record<string, string | string[]>) =>
    (
      await new ListTemplatesUseCase({
        listAll: async () => [sms, welcome],
      } as unknown as TemplateRepository).execute(
        query,
        "/api/notifications/templates",
      )
    ).data.map((row) => row.id);

  test("a channel or status keeps only its rows; several values are any of them", async () => {
    expect(await filtered({ channel: "sms" })).toEqual(["s1"]);
    expect(await filtered({ status: "draft" })).toEqual(["e1"]);
    expect(await filtered({ channel: ["sms", "email"] })).toEqual(["s1", "e1"]);
    expect(await filtered({ channel: "email", status: "published" })).toEqual(
      [],
    );
  });

  test("the search matches the key or the subject, ignoring case", async () => {
    expect(await filtered({ q: "ACCOUNT.CODE" })).toEqual(["s1"]);
    expect(await filtered({ q: "welcome" })).toEqual(["e1"]);
    expect(await filtered({ q: "nobody" })).toEqual([]);
  });

  test("a value the filter does not know is a 400, not an empty page", async () => {
    const outcome = await filtered({ channel: "fax" }).catch((e) => e);
    expect(outcome).toBeInstanceOf(BadRequestException);
    expect(outcome.message).toBe("fax is not a valid channel filter.");
  });
});

const draft = {
  body: "Hello {{name}}",
  channel: "email" as const,
  key: "account.issued",
  locale: "en",
  secrets: [],
  subject: "Welcome",
  variables: ["name"],
};

const auditLog = () => {
  type Event = { actorId?: string; detail?: string | null; type: string };
  const audited: Event[] = [];
  const audit = {
    record: async (event: Event) => {
      audited.push({
        actorId: event.actorId,
        detail: event.detail,
        type: event.type,
      });
    },
  } as unknown as AuditTrail;
  return { audit, audited };
};

describe("CreateTemplateUseCase", () => {
  test("numbers the draft after the highest version its wording has reached", async () => {
    const { audit, audited } = auditLog();
    const created: number[] = [];
    const asked: string[][] = [];
    const templates = {
      create: async (_draft: unknown, version: number) => {
        created.push(version);
        return "t4";
      },
      highestVersion: async (key: string, channel: string, locale: string) => {
        asked.push([key, channel, locale]);
        return 3;
      },
    } as unknown as TemplateRepository;

    expect(
      await new CreateTemplateUseCase(templates, audit).execute(draft, "op"),
    ).toEqual({ id: "t4", version: 4 });
    expect(asked).toEqual([["account.issued", "email", "en"]]);
    expect(created).toEqual([4]);
    expect(audited).toEqual([
      {
        actorId: "op",
        detail: "account.issued:email:en:v4",
        type: "notification.template.created",
      },
    ]);
  });

  test("the first draft of a wording is version 1", async () => {
    const { audit } = auditLog();
    const templates = {
      create: async () => "t1",
      highestVersion: async () => 0,
    } as unknown as TemplateRepository;
    expect(
      (await new CreateTemplateUseCase(templates, audit).execute(draft, "op"))
        .version,
    ).toBe(1);
  });

  test("a draft that lost the version to a concurrent save is a 409, unaudited", async () => {
    const { audit, audited } = auditLog();
    const templates = {
      create: async () => "",
      highestVersion: async () => 1,
    } as unknown as TemplateRepository;
    await expect(
      new CreateTemplateUseCase(templates, audit).execute(draft, "op"),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(audited).toEqual([]);
  });
});

describe("DeleteTemplateUseCase", () => {
  test("discarding a draft records which version went", async () => {
    const { audit, audited } = auditLog();
    const templates = {
      deleteDraft: async (id: string) =>
        template(id, "account.a", 2, "2026-01-01T00:00:00Z"),
    } as unknown as TemplateRepository;
    await new DeleteTemplateUseCase(templates, audit).execute("t1", "op");
    expect(audited).toEqual([
      {
        actorId: "op",
        detail: "account.a:email:en:v2",
        type: "notification.template.deleted",
      },
    ]);
  });

  test("nothing deleted (the repository found no draft by that id) is a 404, unaudited", async () => {
    const { audit, audited } = auditLog();
    const templates = {
      deleteDraft: async () => undefined,
    } as unknown as TemplateRepository;
    await expect(
      new DeleteTemplateUseCase(templates, audit).execute("t1", "op"),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(audited).toEqual([]);
  });
});
