import {
  createDocumentFolderRequestSchema,
  reorderRequestSchema,
  moveDocumentRequestSchema,
  moveDocumentFolderRequestSchema,
  updateDocumentFolderRequestSchema,
  type AuthContext,
} from "@sharebrain/contracts";
import { documentFolders, documents, projectModules } from "@sharebrain/db/schema";
import { z } from "zod";
import { and, asc, count, eq, isNull } from "drizzle-orm";

import { ApiError } from "../../app/api-error";
import { parseJson } from "../../app/validation";
import { serializeDocumentFolder } from "../shared/serializers";
import { appendSortKey, nextSortKey } from "../shared/sort-key";
import { assertProjectEditor, ensureProjectForRead, ensureProjectIsActive } from "../projects/project-access";

import type { DatabaseClient } from "@sharebrain/db";

export class DocumentFoldersService {
  constructor(private readonly db: DatabaseClient) {}

  async list(auth: AuthContext, projectId: string, moduleId: string) {
    await ensureProjectForRead(this.db, auth, projectId);
    const rows = await this.db
      .select()
      .from(documentFolders)
      .where(
        and(
          eq(documentFolders.tenantId, auth.tenantId),
          eq(documentFolders.projectId, projectId),
          eq(documentFolders.moduleId, moduleId),
          isNull(documentFolders.deletedAt),
        ),
      )
      .orderBy(asc(documentFolders.sortKey));
    const counts = await this.db
      .select({ id: documents.folderId, total: count() })
      .from(documents)
      .where(
        and(
          eq(documents.tenantId, auth.tenantId),
          eq(documents.projectId, projectId),
          eq(documents.moduleId, moduleId),
          isNull(documents.deletedAt),
        ),
      )
      .groupBy(documents.folderId);
    const totals = new Map(counts.map((row) => [row.id, row.total]));
    const children = new Map<string, number>();
    for (const { parentFolderId: id } of rows) if (id) children.set(id, (children.get(id) ?? 0) + 1);
    return rows.map((row) =>
      serializeDocumentFolder(row, {
        childCount: children.get(row.id) ?? 0,
        documentCount: totals.get(row.id) ?? 0,
      }),
    );
  }

  async treeDocuments(auth: AuthContext, projectId: string, moduleId: string) {
    await ensureProjectForRead(this.db, auth, projectId);
    await this.ensureModule(auth, projectId, moduleId);
    return this.db
      .select({ id: documents.id, title: documents.title, folderId: documents.folderId })
      .from(documents)
      .where(
        and(
          eq(documents.tenantId, auth.tenantId),
          eq(documents.projectId, projectId),
          eq(documents.moduleId, moduleId),
          isNull(documents.moduleRecordId),
          isNull(documents.deletedAt),
        ),
      )
      .orderBy(asc(documents.sortKey));
  }

  async reorder(auth: AuthContext, projectId: string, moduleId: string, input: unknown) {
    assertProjectEditor(auth);
    await ensureProjectIsActive(this.db, auth, projectId);
    await this.ensureModule(auth, projectId, moduleId);
    const { ids, folderId, kind } = parseJson(
      reorderRequestSchema.extend({
        folderId: moveDocumentRequestSchema.shape.folderId,
        kind: z.enum(["folder", "document"]),
      }),
      input,
    );
    return this.db.transaction(async (tx) => {
      const table = kind === "folder" ? documentFolders : documents;
      const parent = kind === "folder" ? documentFolders.parentFolderId : documents.folderId;
      const scope = and(
        eq(table.tenantId, auth.tenantId),
        eq(table.projectId, projectId),
        eq(table.moduleId, moduleId),
        isNull(table.deletedAt),
        folderId ? eq(parent, folderId) : isNull(parent),
        kind === "document" ? isNull(documents.moduleRecordId) : undefined,
      );
      const rows = await tx.select({ id: table.id }).from(table).where(scope).for("update");
      const requested = new Set(ids);
      if (requested.size !== ids.length || rows.length !== ids.length || rows.some((r) => !requested.has(r.id)))
        throw new ApiError("ORDER_CHANGED", "列表已变化，请刷新后重试。", 409);
      for (const [i, id] of ids.entries())
        await tx
          .update(table)
          .set({ sortKey: nextSortKey(i), updatedBy: auth.userId, updatedAt: new Date() })
          .where(and(scope, eq(table.id, id)));
      return { ids };
    });
  }

  async create(auth: AuthContext, projectId: string, input: unknown) {
    assertProjectEditor(auth);
    await ensureProjectIsActive(this.db, auth, projectId);
    const payload = parseJson(createDocumentFolderRequestSchema, input);
    await this.ensureModule(auth, projectId, payload.moduleId);
    if (payload.parentFolderId) await this.ensureFolder(auth, projectId, payload.moduleId, payload.parentFolderId);
    await this.ensureUniqueName(auth, projectId, payload.moduleId, payload.parentFolderId ?? null, payload.name);
    const now = new Date();
    const [folder] = await this.db
      .insert(documentFolders)
      .values({
        tenantId: auth.tenantId,
        projectId,
        moduleId: payload.moduleId,
        parentFolderId: payload.parentFolderId ?? null,
        name: payload.name,
        sortKey: appendSortKey(),
        createdBy: auth.userId,
        updatedBy: auth.userId,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!folder) throw new ApiError("FOLDER_CREATE_FAILED", "目录创建失败。", 500);
    return serializeDocumentFolder(folder, { childCount: 0, documentCount: 0 });
  }

  async rename(auth: AuthContext, folderId: string, input: unknown) {
    assertProjectEditor(auth);
    const payload = parseJson(updateDocumentFolderRequestSchema, input);
    const folder = await this.getFolder(auth, folderId, true);
    await this.ensureUniqueName(
      auth,
      folder.projectId,
      folder.moduleId,
      folder.parentFolderId,
      payload.name,
      folder.id,
    );
    const [updated] = await this.db
      .update(documentFolders)
      .set({ name: payload.name, updatedBy: auth.userId, updatedAt: new Date() })
      .where(eq(documentFolders.id, folder.id))
      .returning();
    if (!updated) throw new ApiError("FOLDER_UPDATE_FAILED", "目录更新失败。", 500);
    return serializeDocumentFolder(updated, await this.getCounts(auth, folder.id));
  }

  async move(auth: AuthContext, folderId: string, input: unknown) {
    assertProjectEditor(auth);
    const payload = parseJson(moveDocumentFolderRequestSchema, input);
    const folder = await this.getFolder(auth, folderId, true);
    if (payload.parentFolderId === folder.id) throw new ApiError("FOLDER_CYCLE", "目录不能移动到自身。", 422);
    if (payload.parentFolderId) {
      const target = await this.ensureFolder(auth, folder.projectId, folder.moduleId, payload.parentFolderId);
      if (await this.isDescendant(auth, folder.id, target.id))
        throw new ApiError("FOLDER_CYCLE", "目录不能移动到自己的子目录。", 422);
    }
    await this.ensureUniqueName(
      auth,
      folder.projectId,
      folder.moduleId,
      payload.parentFolderId,
      folder.name,
      folder.id,
    );
    const [updated] = await this.db
      .update(documentFolders)
      .set({ parentFolderId: payload.parentFolderId, updatedBy: auth.userId, updatedAt: new Date() })
      .where(eq(documentFolders.id, folder.id))
      .returning();
    if (!updated) throw new ApiError("FOLDER_MOVE_FAILED", "目录移动失败。", 500);
    return serializeDocumentFolder(updated, await this.getCounts(auth, folder.id));
  }

  async remove(auth: AuthContext, folderId: string) {
    assertProjectEditor(auth);
    const folder = await this.getFolder(auth, folderId, true);
    const siblings = await this.db
      .select({ id: documentFolders.id, name: documentFolders.name })
      .from(documentFolders)
      .where(
        and(
          eq(documentFolders.tenantId, auth.tenantId),
          eq(documentFolders.projectId, folder.projectId),
          eq(documentFolders.moduleId, folder.moduleId),
          folder.parentFolderId
            ? eq(documentFolders.parentFolderId, folder.parentFolderId)
            : isNull(documentFolders.parentFolderId),
          isNull(documentFolders.deletedAt),
        ),
      );
    const children = await this.db
      .select({ id: documentFolders.id, name: documentFolders.name })
      .from(documentFolders)
      .where(
        and(
          eq(documentFolders.tenantId, auth.tenantId),
          eq(documentFolders.projectId, folder.projectId),
          eq(documentFolders.moduleId, folder.moduleId),
          eq(documentFolders.parentFolderId, folder.id),
          isNull(documentFolders.deletedAt),
        ),
      );
    const names = new Set(
      siblings.filter((sibling) => sibling.id !== folder.id).map((sibling) => sibling.name.toLocaleLowerCase()),
    );
    if (children.some((child) => names.has(child.name.toLocaleLowerCase()))) {
      throw new ApiError(
        "FOLDER_DELETE_NAME_CONFLICT",
        "删除目录会产生同级重名目录，请先重命名其中一个目录。",
        409,
      );
    }
    const now = new Date();
    await this.db.transaction(async (tx) => {
      await tx
        .update(documentFolders)
        .set({ deletedAt: now, updatedBy: auth.userId, updatedAt: now })
        .where(eq(documentFolders.id, folder.id));
      await tx
        .update(documentFolders)
        .set({ parentFolderId: folder.parentFolderId, updatedBy: auth.userId, updatedAt: now })
        .where(
          and(
            eq(documentFolders.tenantId, auth.tenantId),
            eq(documentFolders.parentFolderId, folder.id),
            isNull(documentFolders.deletedAt),
          ),
        );
      await tx
        .update(documents)
        .set({ folderId: folder.parentFolderId, updatedBy: auth.userId, updatedAt: now })
        .where(
          and(
            eq(documents.tenantId, auth.tenantId),
            eq(documents.folderId, folder.id),
            isNull(documents.deletedAt),
          ),
        );
    });
    return { id: folder.id, deleted: true };
  }

  async moveDocument(auth: AuthContext, documentId: string, input: unknown) {
    assertProjectEditor(auth);
    const payload = parseJson(moveDocumentRequestSchema, input);
    const [document] = await this.db
      .select()
      .from(documents)
      .where(and(eq(documents.id, documentId), eq(documents.tenantId, auth.tenantId), isNull(documents.deletedAt)))
      .limit(1);
    if (!document) throw new ApiError("DOCUMENT_NOT_FOUND", "文档不存在。", 404);
    await ensureProjectIsActive(this.db, auth, document.projectId);
    if (payload.folderId) await this.ensureFolder(auth, document.projectId, document.moduleId, payload.folderId);
    const [updated] = await this.db
      .update(documents)
      .set({ folderId: payload.folderId, updatedBy: auth.userId, updatedAt: new Date() })
      .where(eq(documents.id, document.id))
      .returning();
    if (!updated) throw new ApiError("DOCUMENT_MOVE_FAILED", "文档移动失败。", 500);
    return updated;
  }

  private async getFolder(auth: AuthContext, folderId: string, write: boolean) {
    const [folder] = await this.db
      .select()
      .from(documentFolders)
      .where(
        and(
          eq(documentFolders.id, folderId),
          eq(documentFolders.tenantId, auth.tenantId),
          isNull(documentFolders.deletedAt),
        ),
      )
      .limit(1);
    if (!folder) throw new ApiError("FOLDER_NOT_FOUND", "目录不存在。", 404);
    if (write) await ensureProjectIsActive(this.db, auth, folder.projectId);
    else await ensureProjectForRead(this.db, auth, folder.projectId);
    return folder;
  }

  private async ensureFolder(auth: AuthContext, projectId: string, moduleId: string, folderId: string) {
    const folder = await this.getFolder(auth, folderId, false);
    if (folder.projectId !== projectId || folder.moduleId !== moduleId)
      throw new ApiError("FOLDER_SCOPE_MISMATCH", "目录必须属于当前项目和模块。", 404);
    return folder;
  }

  private async ensureModule(auth: AuthContext, projectId: string, moduleId: string) {
    const [module] = await this.db
      .select({ id: projectModules.id })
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
    if (!module) throw new ApiError("MODULE_NOT_FOUND", "模块不存在。", 404);
  }

  private async isDescendant(auth: AuthContext, ancestorId: string, candidateId: string) {
    const rows = await this.db
      .select({ id: documentFolders.id, parentFolderId: documentFolders.parentFolderId })
      .from(documentFolders)
      .where(and(eq(documentFolders.tenantId, auth.tenantId), isNull(documentFolders.deletedAt)));
    const parents = new Map(rows.map((row) => [row.id, row.parentFolderId]));
    let current: string | null = candidateId;
    while (current) {
      if (current === ancestorId) return true;
      current = parents.get(current) ?? null;
    }
    return false;
  }

  private async getCounts(auth: AuthContext, folderId: string) {
    const children = await this.db
      .select({ id: documentFolders.id })
      .from(documentFolders)
      .where(
        and(
          eq(documentFolders.tenantId, auth.tenantId),
          eq(documentFolders.parentFolderId, folderId),
          isNull(documentFolders.deletedAt),
        ),
      );
    const docs = await this.db
      .select({ id: documents.id })
      .from(documents)
      .where(
        and(eq(documents.tenantId, auth.tenantId), eq(documents.folderId, folderId), isNull(documents.deletedAt)),
      );
    return { childCount: children.length, documentCount: docs.length };
  }

  private async ensureUniqueName(
    auth: AuthContext,
    projectId: string,
    moduleId: string,
    parentFolderId: string | null,
    name: string,
    exceptId?: string,
  ) {
    const siblings = await this.db
      .select({ id: documentFolders.id, name: documentFolders.name })
      .from(documentFolders)
      .where(
        and(
          eq(documentFolders.tenantId, auth.tenantId),
          eq(documentFolders.projectId, projectId),
          eq(documentFolders.moduleId, moduleId),
          parentFolderId
            ? eq(documentFolders.parentFolderId, parentFolderId)
            : isNull(documentFolders.parentFolderId),
          isNull(documentFolders.deletedAt),
        ),
      );
    if (
      siblings.some(
        (folder) => folder.id !== exceptId && folder.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
      )
    ) {
      throw new ApiError("FOLDER_NAME_EXISTS", "同一目录下不能有重名文件夹。", 409);
    }
  }
}
