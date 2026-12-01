import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { type Collection } from "@repo/contracts";
import {
  type TemplateRow,
  NOTIFICATION_CHANNELS,
  TEMPLATE_STATUSES,
} from "@repo/contracts/notifications";

import { conflictOnUniqueViolation } from "../../../../platform/database/unique-violation";
import {
  pageCollection,
  parseCollectionQuery,
  type QueryRecord,
} from "../../../../platform/http/collection";
import {
  AUDIT_TRAIL,
  type AuditTrail,
} from "../../../audit/application/audit.facade";
import {
  NOTIFICATION_UNIT_OF_WORK,
  type NotificationUnitOfWork,
} from "../../domain/repositories/notification.unit-of-work";
import {
  TEMPLATE_REPOSITORY,
  type TemplateRepository,
} from "../../domain/repositories/template.repository";
import {
  TemplateDraft,
  type TemplateDraftProps,
} from "../../domain/value-objects/template-draft.vo";

/**
 * Which wording an audit event is about. Never the subject or the body: the
 * trail records that the text changed, and the template table holds the text.
 */
const templateDetail = (template: {
  channel: string;
  key: string;
  locale: string;
  version: number;
}): string =>
  `${template.key}:${template.channel}:${template.locale}:v${template.version}`;

const TEMPLATE_SORT_FIELDS = [
  "key",
  "channel",
  "locale",
  "version",
  "updatedAt",
] as const satisfies readonly (keyof TemplateRow)[];
type TemplateSortField = (typeof TEMPLATE_SORT_FIELDS)[number];

/**
 * The wording, listed for the admin app.
 *
 * Filtered, sorted and paged in memory rather than in SQL, because the default ordering
 * is compound — key, then channel, then locale, then newest version — and the
 * list is small enough that the whole of it is one round trip. The message log,
 * which is not small, is paged in the database instead.
 */
@Injectable()
export class ListTemplatesUseCase {
  constructor(
    @Inject(TEMPLATE_REPOSITORY)
    private readonly templates: TemplateRepository,
  ) {}

  async execute(
    rawQuery: QueryRecord,
    path: string,
  ): Promise<Collection<TemplateRow>> {
    const templates = await this.templates.listAll();
    const rows: TemplateRow[] = templates.map((template) => ({
      body: template.body,
      channel: template.channel,
      id: template.id,
      key: template.key,
      locale: template.locale,
      secrets: template.secrets,
      status: template.status,
      subject: template.subject,
      updatedAt: template.updatedAt,
      variables: template.variables,
      version: template.version,
    }));

    const query = parseCollectionQuery(rawQuery, {
      filters: ["channel", "status"],
      filterValues: {
        channel: NOTIFICATION_CHANNELS,
        status: TEMPLATE_STATUSES,
      },
      sortable: TEMPLATE_SORT_FIELDS,
    });

    const filtered = rows.filter(
      (row) =>
        (query.filters.channel!.length === 0 ||
          query.filters.channel!.includes(row.channel)) &&
        (query.filters.status!.length === 0 ||
          query.filters.status!.includes(row.status)) &&
        (!query.search ||
          `${row.key} ${row.subject ?? ""}`
            .toLocaleLowerCase()
            .includes(query.search.toLocaleLowerCase())),
    );

    // A requested sort wins; the sort is stable, so ties keep listAll's order.
    filtered.sort((first, second) => {
      for (const { direction, field } of query.sort) {
        const left = first[field as TemplateSortField];
        const right = second[field as TemplateSortField];
        const order = left < right ? -1 : left > right ? 1 : 0;
        if (order !== 0) return direction === "desc" ? -order : order;
      }
      return 0;
    });

    return pageCollection(filtered, query, { path, rawQuery });
  }
}

/** A new draft, numbered after the highest version this wording has reached. */
@Injectable()
export class CreateTemplateUseCase {
  constructor(
    @Inject(TEMPLATE_REPOSITORY)
    private readonly templates: TemplateRepository,
    @Inject(AUDIT_TRAIL) private readonly audit: AuditTrail,
  ) {}

  async execute(
    input: TemplateDraftProps,
    authorId: string,
  ): Promise<{ id: string; version: number }> {
    const draft = TemplateDraft.create(input);
    const version =
      (await this.templates.highestVersion(
        draft.key,
        draft.channel,
        draft.locale,
      )) + 1;

    const id = await this.templates.create(draft, version, authorId);
    if (!id)
      throw new ConflictException(
        "Another draft was saved at the same time. Try saving again.",
      );

    await this.audit.record({
      actorId: authorId,
      detail: templateDetail({
        channel: draft.channel,
        key: draft.key,
        locale: draft.locale,
        version,
      }),
      type: "notification.template.created",
    });
    return { id, version };
  }
}

/** Only a draft may be edited; a published version is history. */
@Injectable()
export class EditTemplateUseCase {
  constructor(
    @Inject(TEMPLATE_REPOSITORY)
    private readonly templates: TemplateRepository,
    @Inject(AUDIT_TRAIL) private readonly audit: AuditTrail,
  ) {}

  async execute(
    id: string,
    input: TemplateDraftProps,
    expectedUpdatedAt: Date,
    authorId: string,
  ): Promise<void> {
    const draft = TemplateDraft.create(input);
    // The editor lets a draft change its key, channel or locale while keeping
    // its version, which can land on a version that wording already has.
    const edited = await conflictOnUniqueViolation(
      () => this.templates.updateDraft(id, draft, authorId, expectedUpdatedAt),
      "That wording already has a version with this number. Create a new draft for it instead.",
    );

    if (!edited) {
      const current = await this.templates.findById(id);
      if (!current || current.status !== "draft")
        throw new NotFoundException("No draft with that id");
      throw new ConflictException(
        "This draft changed in another editor. Copy your changes, then reopen the draft.",
      );
    }

    const saved = await this.templates.findById(id);
    await this.audit.record({
      actorId: authorId,
      detail: saved && templateDetail(saved),
      type: "notification.template.edited",
    });
  }
}

/**
 * Publishing retires whichever version was published before it, in one
 * transaction: the unique index allows a single published row per key, channel
 * and locale, so the two writes cannot be separated.
 */
@Injectable()
export class PublishTemplateUseCase {
  constructor(
    @Inject(NOTIFICATION_UNIT_OF_WORK)
    private readonly unitOfWork: NotificationUnitOfWork,
    @Inject(AUDIT_TRAIL) private readonly audit: AuditTrail,
  ) {}

  async execute(id: string, actorId: string): Promise<void> {
    // Two drafts of one wording published at once: the second waits on the
    // first (its row lock, or its uncommitted index entry), then its publish
    // meets the first's on `notificationTemplate_published_idx`.
    const draft = await conflictOnUniqueViolation(
      () =>
        this.unitOfWork.transaction(async ({ templates }) => {
          // Only a draft: republishing a retired version would silently
          // replace whichever wording is live now, from a list someone loaded
          // earlier.
          const draft = await templates.findById(id);
          if (!draft || draft.status !== "draft")
            throw new NotFoundException("No draft with that id");

          await templates.archivePublished(
            draft.key,
            draft.channel,
            draft.locale,
          );
          // A discard, or an edit that moves the draft to another key, channel
          // or locale, can land between the read and here; throwing rolls the
          // archive back, so the live wording stays.
          if (!(await templates.publish(draft))) {
            const current = await templates.findById(id);
            if (!current || current.status !== "draft")
              throw new NotFoundException("No draft with that id");
            throw new ConflictException(
              "This draft changed while it was being published. Reload, then publish again.",
            );
          }
          return draft;
        }),
      "Another version of this wording was published at the same time. Reload, then publish again.",
    );

    // Publishing replaces the text every recipient of this key receives.
    await this.audit.record({
      actorId,
      detail: templateDetail(draft),
      type: "notification.template.published",
    });
  }
}

@Injectable()
export class DeleteTemplateUseCase {
  constructor(
    @Inject(TEMPLATE_REPOSITORY)
    private readonly templates: TemplateRepository,
    @Inject(AUDIT_TRAIL) private readonly audit: AuditTrail,
  ) {}

  async execute(id: string, actorId: string): Promise<void> {
    const deleted = await this.templates.deleteDraft(id);
    if (!deleted) throw new NotFoundException("No draft with that id");

    await this.audit.record({
      actorId,
      detail: templateDetail(deleted),
      type: "notification.template.deleted",
    });
  }
}
