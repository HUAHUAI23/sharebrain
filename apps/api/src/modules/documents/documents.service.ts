import {
  createDocumentRequestSchema,
  documentDiscussionListSchema,
  markDocumentDiscussionsReadRequestSchema,
  markDocumentDiscussionsReadResponseSchema,
  documentDiscussionsResponseSchema,
  extractDocumentInlineMediaIds,
  updateDocumentRequestSchema,
  type AuthContext,
} from "@sharebrain/contracts";
import {
  materializeAutoVersion,
  recordStandaloneDocumentActivity,
  syncDocumentInlineMediaUsagesWithClient,
} from "@sharebrain/db";
import {
  documentDiscussionReadStates,
  documentReviewStates,
  documentVersions,
  documentFolders,
  documents,
  moduleRecords,
  projectModules,
} from "@sharebrain/db/schema";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";

import { ApiError } from "../../app/api-error";
import { parseJson } from "../../app/validation";
import { IndexerService } from "../indexer/indexer.service";
import {
  serializeDocumentDetail,
  serializeDocumentMetadata,
  serializeDocumentPreview,
  serializeDocumentSummary,
} from "../shared/serializers";
import { appendSortKey } from "../shared/sort-key";
import { assertProjectEditor, ensureProjectForRead, ensureProjectIsActive } from "../projects/project-access";

import type { DatabaseClient } from "@sharebrain/db";
import type { ServerEnv } from "@sharebrain/config";

const emptyPlateJson = [{ type: "p", children: [{ text: "" }] }];
const documentPreviewBlockLimit = 24;

function toIsoTimestamp(value: Date | string) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export class DocumentsService {
  private readonly indexer: IndexerService;

  constructor(
    private readonly db: DatabaseClient,
    private readonly env: ServerEnv,
  ) {
    this.indexer = new IndexerService(db, env.KNOWLEDGE_INDEX_ENABLED);
  }

  async listByProject(auth: AuthContext, projectId: string, moduleId?: string | null, moduleRecordId?: string | null, folderId?: string | null) {
    await ensureProjectForRead(this.db, auth, projectId);
    if (moduleId) {
      await this.ensureModuleInProject(auth, projectId, moduleId);
    }
    if (moduleRecordId) {
      await this.ensureRecordInContainer(auth, projectId, moduleId ?? null, moduleRecordId);
    }
    if (folderId) await this.ensureFolder(auth, projectId, moduleId, folderId);

    const conditions = [eq(documents.tenantId, auth.tenantId), eq(documents.projectId, projectId), isNull(documents.deletedAt)];
    if (moduleId) {
      conditions.push(eq(documents.moduleId, moduleId));
    }
    if (moduleRecordId) {
      conditions.push(eq(documents.moduleRecordId, moduleRecordId));
    }
    conditions.push(folderId ? eq(documents.folderId, folderId) : isNull(documents.folderId));

    const rows = await this.db
      .select()
      .from(documents)
      .where(and(...conditions))
      .orderBy(asc(documents.sortKey));

    const breadcrumb = await this.getBreadcrumb(auth, folderId ?? null);
    return rows.map(row => serializeDocumentSummary(row, breadcrumb));
  }

  async create(auth: AuthContext, projectId: string, input: unknown) {
    assertProjectEditor(auth);
    await ensureProjectIsActive(this.db, auth, projectId);
    const payload = parseJson(createDocumentRequestSchema, input);
    await this.ensureModuleInProject(auth, projectId, payload.moduleId);
    if (payload.moduleRecordId) {
      await this.ensureRecordInContainer(auth, projectId, payload.moduleId, payload.moduleRecordId);
    }
    if (payload.folderId) await this.ensureFolder(auth, projectId, payload.moduleId, payload.folderId);

    const now = new Date();
    const document = await this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(documents)
        .values({
          tenantId: auth.tenantId,
          projectId,
          moduleId: payload.moduleId,
          moduleRecordId: payload.moduleRecordId ?? null,
          folderId: payload.folderId ?? null,
          title: payload.title,
          status: "active",
          visibility: "tenant",
          currentVersion: 1,
          sortKey: appendSortKey(),
          createdBy: auth.userId,
          updatedBy: auth.userId,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!created) return null;
      await materializeAutoVersion(tx, {
        tenantId: auth.tenantId,
        documentId: created.id,
        value: emptyPlateJson,
        userId: auth.userId,
        now,
      });
      if (this.env.DOCUMENT_ACTIVITY_HISTORY_ENABLED) {
        await recordStandaloneDocumentActivity(tx, {
          tenantId: auth.tenantId,
          documentId: created.id,
          actorId: auth.userId,
          type: "document_created",
          sourceKey: `document-created:${created.id}`,
          details: { kind: "document_created", title: created.title },
          occurredAt: now,
          now,
        });
      }
      return created;
    });

    if (!document) {
      throw new ApiError("DOCUMENT_CREATE_FAILED", "文档创建失败。", 500);
    }

    await this.indexer.indexDocument(auth, document.id, emptyPlateJson, "");
    return serializeDocumentSummary(document, await this.getBreadcrumb(auth, document.folderId));
  }

  async get(auth: AuthContext, documentId: string) {
    const document = await this.ensureDocument(auth, documentId);
    const [version] = await this.db
      .select()
      .from(documentVersions)
      .where(and(eq(documentVersions.tenantId, auth.tenantId), eq(documentVersions.documentId, document.id)))
      .orderBy(desc(documentVersions.versionNo))
      .limit(1);

    return serializeDocumentDetail(document, version);
  }

  async getMetadata(auth: AuthContext, documentId: string) {
    return serializeDocumentMetadata(
      await this.ensureDocument(auth, documentId),
    );
  }

  async getPreview(auth: AuthContext, documentId: string) {
    const document = await this.ensureDocument(auth, documentId);
    const [version] = await this.db
      .select({
        plateJson: sql<unknown[]>`
          coalesce(
            (
              select jsonb_agg(item.value order by item.ordinality)
              from jsonb_array_elements(${documentVersions.plateJson})
                with ordinality as item(value, ordinality)
              where item.ordinality <= ${documentPreviewBlockLimit}
            ),
            '[]'::jsonb
          )
        `,
        totalBlocks: sql<number>`jsonb_array_length(${documentVersions.plateJson})`,
      })
      .from(documentVersions)
      .where(
        and(
          eq(documentVersions.tenantId, auth.tenantId),
          eq(documentVersions.documentId, document.id),
        ),
      )
      .orderBy(desc(documentVersions.versionNo))
      .limit(1);
    const value = Array.isArray(version?.plateJson) ? version.plateJson : emptyPlateJson;
    const totalBlocks = Number(version?.totalBlocks ?? 0);

    return serializeDocumentPreview(
      document,
      value,
      Number.isSafeInteger(totalBlocks) && totalBlocks >= 0
        ? totalBlocks
        : value.length,
    );
  }

  async getDiscussions(auth: AuthContext, documentId: string) {
    const document = await this.ensureDocument(auth, documentId);
    const [reviewState] = await this.db
      .select({ discussions: documentReviewStates.discussions })
      .from(documentReviewStates)
      .where(and(eq(documentReviewStates.tenantId, auth.tenantId), eq(documentReviewStates.documentId, document.id)))
      .limit(1);
    const readStates = await this.db
      .select({
        activityKey: documentDiscussionReadStates.activityKey,
        discussionId: documentDiscussionReadStates.discussionId,
        readAt: documentDiscussionReadStates.readAt,
      })
      .from(documentDiscussionReadStates)
      .where(
        and(
          eq(documentDiscussionReadStates.tenantId, auth.tenantId),
          eq(documentDiscussionReadStates.documentId, document.id),
          eq(documentDiscussionReadStates.userId, auth.userId),
          isNull(documentDiscussionReadStates.deletedAt),
        ),
      );

    const parsed = documentDiscussionListSchema.safeParse(reviewState?.discussions ?? []);

    return documentDiscussionsResponseSchema.parse({
      discussions: parsed.success ? parsed.data : [],
      readStates: readStates.map((state) => ({
        activityKey: state.activityKey,
        discussionId: state.discussionId,
        readAt: toIsoTimestamp(state.readAt),
      })),
    });
  }

  async markDiscussionsRead(auth: AuthContext, documentId: string, input: unknown) {
    const document = await this.ensureDocument(auth, documentId);
    const payload = parseJson(markDocumentDiscussionsReadRequestSchema, input);
    const now = new Date();
    const itemsByDiscussionId = new Map(payload.items.map((item) => [item.discussionId, item]));

    const readStates = await this.db.transaction(async (tx) => {
      await tx
        .insert(documentDiscussionReadStates)
        .values(
          [...itemsByDiscussionId.values()].map((item) => ({
            tenantId: auth.tenantId,
            documentId: document.id,
            userId: auth.userId,
            discussionId: item.discussionId,
            activityKey: item.activityKey,
            readAt: now,
            createdBy: auth.userId,
            updatedBy: auth.userId,
            createdAt: now,
            updatedAt: now,
          })),
        )
        .onConflictDoUpdate({
          target: [
            documentDiscussionReadStates.documentId,
            documentDiscussionReadStates.userId,
            documentDiscussionReadStates.discussionId,
          ],
          set: {
            activityKey: sql`excluded.activity_key`,
            readAt: now,
            updatedBy: auth.userId,
            updatedAt: now,
            deletedAt: null,
          },
        });

      return tx
        .select({
          activityKey: documentDiscussionReadStates.activityKey,
          discussionId: documentDiscussionReadStates.discussionId,
          readAt: documentDiscussionReadStates.readAt,
        })
        .from(documentDiscussionReadStates)
        .where(
          and(
            eq(documentDiscussionReadStates.tenantId, auth.tenantId),
            eq(documentDiscussionReadStates.documentId, document.id),
            eq(documentDiscussionReadStates.userId, auth.userId),
            isNull(documentDiscussionReadStates.deletedAt),
          ),
        );
    });

    return markDocumentDiscussionsReadResponseSchema.parse({
      readStates: readStates.map((state) => ({
        activityKey: state.activityKey,
        discussionId: state.discussionId,
        readAt: toIsoTimestamp(state.readAt),
      })),
    });
  }

  async update(auth: AuthContext, documentId: string, input: unknown) {
    assertProjectEditor(auth);
    const payload = parseJson(updateDocumentRequestSchema, input);
    const existing = await this.ensureDocument(auth, documentId, true);
    const now = new Date();
    const document = await this.db.transaction(async (tx) => {
      const [updatedDocument] = await tx
        .update(documents)
        .set({
          title: payload.title ?? existing.title,
          visibility: payload.visibility ?? existing.visibility,
          updatedBy: auth.userId,
          updatedAt: now,
        })
        .where(eq(documents.id, existing.id))
        .returning();

      if (!updatedDocument) {
        throw new ApiError("DOCUMENT_UPDATE_FAILED", "文档更新失败。", 500);
      }

      if (payload.plateJson !== undefined) {
        await materializeAutoVersion(tx, {
          tenantId: auth.tenantId,
          documentId: updatedDocument.id,
          value: payload.plateJson,
          userId: auth.userId,
        });
        await syncDocumentInlineMediaUsagesWithClient(tx, {
          tenantId: auth.tenantId,
          documentId: updatedDocument.id,
          mediaIds: extractDocumentInlineMediaIds(payload.plateJson),
          userId: auth.userId,
        });
      }

      if (
        this.env.DOCUMENT_ACTIVITY_HISTORY_ENABLED &&
        payload.title !== undefined &&
        payload.title !== existing.title
      ) {
        await recordStandaloneDocumentActivity(tx, {
          tenantId: auth.tenantId,
          documentId: updatedDocument.id,
          actorId: auth.userId,
          type: "title_edited",
          sourceKey: `title:${auth.requestId}`,
          details: {
            kind: "title",
            beforeTitle: existing.title,
            afterTitle: updatedDocument.title,
          },
          occurredAt: now,
          now,
        });
      }

      if(payload.plateJson=== undefined && payload.title!==undefined && payload.title!==existing.title){
        await this.indexer.refreshDocumentTitle(tx,auth,updatedDocument);
      }
      return updatedDocument;
    });

    if (payload.plateJson !== undefined) {
      await this.indexer.indexDocument(auth, document.id, payload.plateJson, payload.plainText);

    }

    return this.get(auth, document.id);
  }

  async softDelete(auth: AuthContext, documentId: string) {
    assertProjectEditor(auth);
    await this.ensureDocument(auth, documentId, true);
    const document = await this.db.transaction(async (tx) => {
      const [deletedDocument] = await tx
        .update(documents)
        .set({ deletedAt: new Date(), status: "deleted", updatedBy: auth.userId, updatedAt: new Date() })
        .where(and(eq(documents.id, documentId), eq(documents.tenantId, auth.tenantId), isNull(documents.deletedAt)))
        .returning();

      if (!deletedDocument) {
        throw new ApiError("DOCUMENT_NOT_FOUND", "文档不存在。", 404);
      }

      await syncDocumentInlineMediaUsagesWithClient(tx, {
        tenantId: auth.tenantId,
        documentId: deletedDocument.id,
        mediaIds: [],
        userId: auth.userId,
      });

      return deletedDocument;
    });

    if (!document) {
      throw new ApiError("DOCUMENT_NOT_FOUND", "文档不存在。", 404);
    }

    await this.indexer.removeDocument(auth, document.id);

    return serializeDocumentSummary(document);
  }

  async restore(auth: AuthContext, documentId: string) {
    assertProjectEditor(auth);
    const [existing] = await this.db.select().from(documents).where(and(eq(documents.id, documentId), eq(documents.tenantId, auth.tenantId))).limit(1);
    if (!existing) throw new ApiError("DOCUMENT_NOT_FOUND", "文档不存在。", 404);
    await ensureProjectIsActive(this.db, auth, existing.projectId);
    const document = await this.db.transaction(async (tx) => {
      const [restoredDocument] = await tx
        .update(documents)
        .set({ deletedAt: null, status: "active", updatedBy: auth.userId, updatedAt: new Date() })
        .where(and(eq(documents.id, documentId), eq(documents.tenantId, auth.tenantId)))
        .returning();

      if (!restoredDocument) {
        throw new ApiError("DOCUMENT_NOT_FOUND", "文档不存在。", 404);
      }

      const [latestVersion] = await tx
        .select({ plateJson: documentVersions.plateJson })
        .from(documentVersions)
        .where(and(eq(documentVersions.tenantId, auth.tenantId), eq(documentVersions.documentId, restoredDocument.id)))
        .orderBy(desc(documentVersions.versionNo))
        .limit(1);

      await syncDocumentInlineMediaUsagesWithClient(tx, {
        tenantId: auth.tenantId,
        documentId: restoredDocument.id,
        mediaIds: extractDocumentInlineMediaIds(latestVersion?.plateJson ?? []),
        userId: auth.userId,
      });

      return restoredDocument;
    });

    if (!document) {
      throw new ApiError("DOCUMENT_NOT_FOUND", "文档不存在。", 404);
    }

    const [latestVersion] = await this.db
      .select({
        plateJson: documentVersions.plateJson,
        plainText: documentVersions.plainText,
        revisionId: documentVersions.revisionId,
      })
      .from(documentVersions)
      .where(
        and(
          eq(documentVersions.tenantId, auth.tenantId),
          eq(documentVersions.documentId, document.id),
        ),
      )
      .orderBy(desc(documentVersions.versionNo))
      .limit(1);
    await this.indexer.indexDocument(
      auth,
      document.id,
      latestVersion?.plateJson ?? [],
      latestVersion?.plainText ?? "",
      latestVersion?.revisionId,
    );
    if (!latestVersion?.revisionId) {
      await this.indexer.enqueueDocument(auth, document.id);
    }

    return serializeDocumentSummary(document, await this.getBreadcrumb(auth, document.folderId));
  }

  private async ensureModuleInProject(auth: AuthContext, projectId: string, moduleId: string) {
    const [module] = await this.db
      .select()
      .from(projectModules)
      .where(
        and(
          eq(projectModules.id, moduleId),
          eq(projectModules.projectId, projectId),
          eq(projectModules.tenantId, auth.tenantId),
          isNull(projectModules.deletedAt),
        ),
      )
      .limit(1);

    if (!module) {
      throw new ApiError("MODULE_NOT_FOUND", "模块不存在。", 404);
    }
    return module;
  }

  private async ensureRecordInContainer(
    auth: AuthContext,
    projectId: string,
    moduleId: string | null,
    moduleRecordId: string,
  ) {
    const conditions = [
      eq(moduleRecords.id, moduleRecordId),
      eq(moduleRecords.projectId, projectId),
      eq(moduleRecords.tenantId, auth.tenantId),
      isNull(moduleRecords.deletedAt),
    ];
    if (moduleId) {
      conditions.push(eq(moduleRecords.moduleId, moduleId));
    }

    const [record] = await this.db
      .select()
      .from(moduleRecords)
      .where(and(...conditions))
      .limit(1);

    if (!record) {
      throw new ApiError("RECORD_NOT_FOUND", "记录不存在。", 404);
    }
    return record;
  }

  private async ensureFolder(auth: AuthContext, projectId: string, moduleId: string | null | undefined, folderId: string) {
    const [folder] = await this.db.select().from(documentFolders).where(and(eq(documentFolders.id, folderId), eq(documentFolders.tenantId, auth.tenantId), eq(documentFolders.projectId, projectId), ...(moduleId ? [eq(documentFolders.moduleId, moduleId)] : []), isNull(documentFolders.deletedAt))).limit(1);
    if (!folder) throw new ApiError("FOLDER_NOT_FOUND", "目录不存在。", 404);
    return folder;
  }

  private async getBreadcrumb(auth: AuthContext, folderId: string | null) {
    const names: string[] = [];
    const seen = new Set<string>();
    let currentId = folderId;
    while (currentId && !seen.has(currentId)) {
      seen.add(currentId);
      const [folder] = await this.db.select({ id: documentFolders.id, name: documentFolders.name, parentFolderId: documentFolders.parentFolderId }).from(documentFolders).where(and(eq(documentFolders.id, currentId), eq(documentFolders.tenantId, auth.tenantId), isNull(documentFolders.deletedAt))).limit(1);
      if (!folder) break;
      names.unshift(folder.name);
      currentId = folder.parentFolderId;
    }
    return names;
  }

  private async ensureDocument(auth: AuthContext, documentId: string, write = false) {
    const [document] = await this.db
      .select()
      .from(documents)
      .where(and(eq(documents.id, documentId), eq(documents.tenantId, auth.tenantId), isNull(documents.deletedAt)))
      .limit(1);

    if (!document) {
      throw new ApiError("DOCUMENT_NOT_FOUND", "文档不存在。", 404);
    }
    if (write) await ensureProjectIsActive(this.db, auth, document.projectId);
    else await ensureProjectForRead(this.db, auth, document.projectId);
    return document;
  }
}
