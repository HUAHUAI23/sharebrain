import { cleanupKnowledgeTargetRows } from "@sharebrain/db";
import {
  archiveProjectRequestSchema,
  createProjectRequestSchema,
  projectListFilterSchema,
  purgeProjectRequestSchema,
  updateProjectRequestSchema,
  type AuthContext,
} from "@sharebrain/contracts";
import {
  auditLogs,
  documents,
  documentRevisions,
  mediaDeletionJobs,
  mediaObjects,
  mediaUsages,
  documentVersions,
  moduleTemplateFields,
  moduleTemplates,
  knowledgeSourceScores,
  projectModuleFields,
  projectModules,
  projectRecents,
  projects,
} from "@sharebrain/db/schema";
import { and, desc, eq, inArray, isNull, isNotNull } from "drizzle-orm";

import { ApiError } from "../../app/api-error";
import { parseJson } from "../../app/validation";
import { IndexerService } from "../indexer/indexer.service";
import { serializeProject, serializeProjectRecent } from "../shared/serializers";

import type { DatabaseClient } from "@sharebrain/db";
import type { ServerEnv } from "@sharebrain/config";

export class ProjectsService {
  private readonly indexer: IndexerService;

  constructor(private readonly db: DatabaseClient, env: ServerEnv) {
    this.indexer = new IndexerService(db, env.KNOWLEDGE_INDEX_ENABLED);
  }

  async list(auth: AuthContext, filter: unknown = "active") {
    const status = parseJson(projectListFilterSchema, filter);
    const stateCondition = status === "trash" ? isNotNull(projects.deletedAt) : and(isNull(projects.deletedAt), eq(projects.status, status));
    const rows = await this.db
      .select()
      .from(projects)
      .where(and(eq(projects.tenantId, auth.tenantId), stateCondition))
      .orderBy(desc(projects.updatedAt));

    return rows.map((row) => ({ ...serializeProject(row), deletedAt: row.deletedAt?.toISOString() ?? null, capabilities: this.capabilities(auth, row) }));
  }

  async listRecents(auth: AuthContext) {
    const rows = await this.db
      .select({ project: projects, recent: projectRecents })
      .from(projectRecents)
      .innerJoin(projects, eq(projectRecents.projectId, projects.id))
      .where(
        and(
          eq(projectRecents.tenantId, auth.tenantId),
          eq(projectRecents.userId, auth.userId),
          isNull(projects.deletedAt),
          eq(projects.status, "active"),
        ),
      )
      .orderBy(desc(projectRecents.lastViewedAt))
      .limit(12);

    return rows.map((row) => ({ ...serializeProjectRecent(row.project, row.recent), capabilities: this.capabilities(auth, row.project) }));
  }

  async get(auth: AuthContext, projectId: string) {
    const [project] = await this.db
      .select()
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.tenantId, auth.tenantId), isNull(projects.deletedAt)))
      .limit(1);

    if (!project) {
      throw new ApiError("PROJECT_NOT_FOUND", "项目不存在。", 404);
    }

    await this.touchRecent(auth, project.id);
    return { ...serializeProject(project), deletedAt: null, capabilities: this.capabilities(auth, project) };
  }

  async create(auth: AuthContext, input: unknown) {
    const payload = parseJson(createProjectRequestSchema, input);
    const now = new Date();
    const [created] = await this.db.transaction(async (tx) => {
      const [project] = await tx
        .insert(projects)
        .values({
          tenantId: auth.tenantId,
          name: payload.name,
          description: payload.description ?? null,
          ownerId: auth.userId,
          status: "active",
          tags: [],
          createdBy: auth.userId,
          updatedBy: auth.userId,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      if (!project) {
        throw new ApiError("PROJECT_CREATE_FAILED", "项目创建失败。", 500);
      }

      const templates = await tx
        .select()
        .from(moduleTemplates)
        .where(
          and(
            eq(moduleTemplates.tenantId, auth.tenantId),
            eq(moduleTemplates.includedInNewProjects, true),
            isNull(moduleTemplates.deletedAt),
          ),
        )
        .orderBy(moduleTemplates.sortKey);

      for (const template of templates) {
        const [module] = await tx
          .insert(projectModules)
          .values({
            tenantId: auth.tenantId,
            projectId: project.id,
            sourceTemplateId: template.id,
            key: template.key,
            name: template.name,
            kind: template.kind,
            description: template.description,
            icon: template.icon,
            sortKey: template.sortKey,
            createdBy: auth.userId,
            updatedBy: auth.userId,
            createdAt: now,
            updatedAt: now,
          })
          .returning();

        if (!module) {
          throw new ApiError("MODULE_CREATE_FAILED", "项目模块创建失败。", 500);
        }

        const fields = await tx
          .select()
          .from(moduleTemplateFields)
          .where(and(eq(moduleTemplateFields.tenantId, auth.tenantId), eq(moduleTemplateFields.templateId, template.id), isNull(moduleTemplateFields.deletedAt)))
          .orderBy(moduleTemplateFields.sortKey);

        for (const field of fields) {
          await tx.insert(projectModuleFields).values({
            tenantId: auth.tenantId,
            moduleId: module.id,
            key: field.key,
            label: field.label,
            type: field.type,
            required: field.required,
            defaultKind: field.defaultKind,
            defaultValue: field.defaultValue,
            options: field.options,
            sortKey: field.sortKey,
            createdBy: auth.userId,
            updatedBy: auth.userId,
            createdAt: now,
            updatedAt: now,
          });
        }
      }

      await tx.insert(projectRecents).values({
        tenantId: auth.tenantId,
        userId: auth.userId,
        projectId: project.id,
        lastViewedAt: now,
        createdBy: auth.userId,
        updatedBy: auth.userId,
        createdAt: now,
        updatedAt: now,
      });

      return [project];
    });

    await this.indexer.indexProject(auth, created.id);
    return serializeProject(created);
  }

  async update(auth: AuthContext, projectId: string, input: unknown) {
    const payload = parseJson(updateProjectRequestSchema, input);
    const existing = await this.requireProject(auth, projectId);
    this.assertManage(auth, existing);
    if (existing.status === "archived") throw new ApiError("PROJECT_ARCHIVED", "项目已归档，只能查看。", 409);
    const [project] = await this.db
      .update(projects)
      .set({
        ...payload,
        updatedBy: auth.userId,
        updatedAt: new Date(),
      })
      .where(and(eq(projects.id, projectId), eq(projects.tenantId, auth.tenantId), isNull(projects.deletedAt)))
      .returning();

    if (!project) {
      throw new ApiError("PROJECT_NOT_FOUND", "项目不存在。", 404);
    }

    await this.indexer.indexProject(auth, project.id);
    if (payload.name !== undefined && payload.name !== existing.name) await this.writeAudit(auth, project.id, "project.renamed", { beforeName: existing.name, afterName: project.name });
    return { ...serializeProject(project), capabilities: this.capabilities(auth, project) };
  }

  async archive(auth: AuthContext, projectId: string, input: unknown = {}) {
    parseJson(archiveProjectRequestSchema, input);
    const existing = await this.requireProject(auth, projectId);
    this.assertManage(auth, existing);
    if (existing.status === "archived") return { ...serializeProject(existing), capabilities: this.capabilities(auth, existing) };
    const [project] = await this.db.update(projects).set({ status: "archived", updatedBy: auth.userId, updatedAt: new Date() })
      .where(and(eq(projects.id, projectId), eq(projects.tenantId, auth.tenantId), isNull(projects.deletedAt))).returning();
    if (!project) throw new ApiError("PROJECT_NOT_FOUND", "项目不存在。", 404);
    await this.writeAudit(auth, project.id, "project.archived", {});
    return { ...serializeProject(project), capabilities: this.capabilities(auth, project) };
  }

  async softDelete(auth: AuthContext, projectId: string) {
    const existing = await this.requireProject(auth, projectId);
    this.assertManage(auth, existing);
    const [project] = await this.db
      .update(projects)
      .set({ deletedAt: new Date(), deletedFromStatus: existing.status, updatedBy: auth.userId, updatedAt: new Date() })
      .where(and(eq(projects.id, projectId), eq(projects.tenantId, auth.tenantId), isNull(projects.deletedAt)))
      .returning();

    if (!project) {
      throw new ApiError("PROJECT_NOT_FOUND", "项目不存在。", 404);
    }

    await this.writeAudit(auth, project.id, "project.trashed", { previousStatus: existing.status });
    return { ...serializeProject(project), deletedAt: project.deletedAt?.toISOString() ?? null, capabilities: this.capabilities(auth, project) };
  }

  async restore(auth: AuthContext, projectId: string) {
    const existing = await this.requireProject(auth, projectId, true);
    this.assertManage(auth, existing);
    if (!existing.deletedAt && existing.status === "active") return { ...serializeProject(existing), capabilities: this.capabilities(auth, existing) };
    if (!existing.deletedAt && existing.status === "archived") {
      const [restored] = await this.db.update(projects).set({ status: "active", updatedBy: auth.userId, updatedAt: new Date() }).where(and(eq(projects.id, projectId), eq(projects.tenantId, auth.tenantId), isNull(projects.deletedAt))).returning();
      if (!restored) throw new ApiError("PROJECT_NOT_FOUND", "项目不存在。", 404);

      await this.writeAudit(auth, restored.id, "project.restored", { previousStatus: "archived" });
      return { ...serializeProject(restored), capabilities: this.capabilities(auth, restored) };
    }
    const [project] = await this.db
      .update(projects)
      .set({ deletedAt: null, status: existing.deletedFromStatus ?? "active", deletedFromStatus: null, updatedBy: auth.userId, updatedAt: new Date() })
      .where(and(eq(projects.id, projectId), eq(projects.tenantId, auth.tenantId), isNotNull(projects.deletedAt)))
      .returning();

    if (!project) {
      throw new ApiError("PROJECT_NOT_FOUND", "项目不存在。", 404);
    }


    await this.writeAudit(auth, project.id, "project.restored", { previousStatus: existing.deletedFromStatus ?? "active" });
    return { ...serializeProject(project), capabilities: this.capabilities(auth, project) };
  }

  private async writeAudit(auth: AuthContext, projectId: string, action: string, metadata: Record<string, unknown>) {
    const now = new Date();
    await this.db.insert(auditLogs).values({ tenantId: auth.tenantId, actorId: auth.userId, action, resourceType: "project", resourceId: projectId, projectId, documentId: null, metadata, ip: null, userAgent: null, createdBy: auth.userId, updatedBy: auth.userId, createdAt: now, updatedAt: now, deletedAt: null });
  }

  async purge(auth: AuthContext, projectId: string, input: unknown) {
    const payload = parseJson(purgeProjectRequestSchema, input);
    const project = await this.requireProject(auth, projectId, true);
    this.assertManage(auth, project);
    if (payload.confirmName !== project.name) throw new ApiError("PROJECT_CONFIRMATION_MISMATCH", "输入的项目名称不匹配。", 422);
    if (!project.deletedAt) throw new ApiError("PROJECT_NOT_IN_TRASH", "请先将项目移入回收站。", 409);
    const documentRows = await this.db.select({ id: documents.id }).from(documents).where(and(eq(documents.tenantId, auth.tenantId), eq(documents.projectId, project.id)));
    const documentIds = documentRows.map((document) => document.id);
    const versionRows = documentIds.length ? await this.db.select({ id: documentVersions.id, revisionId: documentVersions.revisionId }).from(documentVersions).where(and(eq(documentVersions.tenantId, auth.tenantId), inArray(documentVersions.documentId, documentIds))) : [];
    const revisionRows = documentIds.length ? await this.db.select({ id: documentRevisions.id }).from(documentRevisions).where(and(eq(documentRevisions.tenantId, auth.tenantId), inArray(documentRevisions.documentId, documentIds))) : [];
    await this.db.transaction(async (tx) => {
      const [locked] = await tx.select({ id: projects.id }).from(projects)
        .where(and(eq(projects.id, project.id), eq(projects.tenantId, auth.tenantId), isNotNull(projects.deletedAt))).for("update");
      if (!locked) throw new ApiError("PROJECT_NOT_IN_TRASH", "项目已恢复。", 409);
      await cleanupKnowledgeTargetRows(tx, { tenantId: auth.tenantId, targetType: "project", targetId: project.id, actorId: auth.userId });
      if (documentIds.length) await tx.delete(knowledgeSourceScores).where(and(
        eq(knowledgeSourceScores.tenantId, auth.tenantId), eq(knowledgeSourceScores.sourceType, "document"),
        inArray(knowledgeSourceScores.sourceId, documentIds),
      ));
      const versionIds = versionRows.map((version) => version.id);
      const revisionIds = [...new Set([...revisionRows.map((revision) => revision.id), ...versionRows.flatMap((version) => version.revisionId ? [version.revisionId] : [])])];
      const mediaResourceIds = [...new Set([...documentIds, ...versionIds, ...revisionIds])];
      if (mediaResourceIds.length) {
        const removedUsages = await tx.update(mediaUsages).set({ deletedAt: new Date(), updatedBy: auth.userId, updatedAt: new Date() })
          .where(and(eq(mediaUsages.tenantId, auth.tenantId), isNull(mediaUsages.deletedAt), inArray(mediaUsages.resourceType, ["document", "document_version", "document_revision"]), inArray(mediaUsages.resourceId, mediaResourceIds)))
          .returning({ mediaId: mediaUsages.mediaId });
        const mediaIds = [...new Set(removedUsages.map(({ mediaId }) => mediaId))];
        for (const mediaId of mediaIds) {
          const remaining = await tx.select({ id: mediaUsages.id }).from(mediaUsages).where(and(eq(mediaUsages.tenantId, auth.tenantId), eq(mediaUsages.mediaId, mediaId), isNull(mediaUsages.deletedAt))).limit(1);
          if (remaining.length) continue;
          const [pending] = await tx.update(mediaObjects).set({ status: "pending_delete", deletedAt: new Date(), updatedBy: auth.userId, updatedAt: new Date() })
            .where(and(eq(mediaObjects.id, mediaId), eq(mediaObjects.tenantId, auth.tenantId), eq(mediaObjects.status, "active"))).returning({ id: mediaObjects.id });
          if (!pending) continue;
          const now = new Date();
          await tx.insert(mediaDeletionJobs).values({ tenantId: auth.tenantId, mediaId, status: "pending", attempts: 0, nextAttemptAt: now, createdBy: auth.userId, updatedBy: auth.userId, createdAt: now, updatedAt: now })
            .onConflictDoUpdate({ target: mediaDeletionJobs.mediaId, set: { status: "pending", attempts: 0, nextAttemptAt: now, lastError: null, completedAt: null, updatedBy: auth.userId, updatedAt: now } });
        }
      }
      await tx.insert(auditLogs).values({
        tenantId: auth.tenantId, actorId: auth.userId, action: "project.permanently_deleted", resourceType: "project", resourceId: project.id,
        projectId: project.id, documentId: null, metadata: { projectName: project.name }, ip: null, userAgent: null,
        createdBy: auth.userId, updatedBy: auth.userId, createdAt: new Date(), updatedAt: new Date(), deletedAt: null,
      });
      await tx.delete(projects).where(and(eq(projects.id, project.id), eq(projects.tenantId, auth.tenantId), isNotNull(projects.deletedAt)));
    });
    return { id: project.id, deleted: true };
  }

  private capabilities(auth: AuthContext, project: typeof projects.$inferSelect) {
    const manage = auth.role === "admin" || project.ownerId === auth.userId;
    const trashed = project.deletedAt !== null;
    return { canRename: manage && !trashed && project.status === "active", canArchive: manage && !trashed && project.status === "active", canRestore: manage && (trashed || project.status === "archived"), canDelete: manage && !trashed, canPurge: manage && trashed, canEditContent: !trashed && project.status === "active" && auth.role !== "viewer" && auth.role !== "auditor", canManageModules: manage && !trashed && project.status === "active" };
  }

  private assertManage(auth: AuthContext, project: typeof projects.$inferSelect) {
    if (auth.role !== "admin" && project.ownerId !== auth.userId) throw new ApiError("FORBIDDEN", "只有项目所有者或空间管理员可以执行此操作。", 403);
  }

  private async requireProject(auth: AuthContext, projectId: string, includeTrash = false) {
    const conditions = [eq(projects.id, projectId), eq(projects.tenantId, auth.tenantId)];
    if (!includeTrash) conditions.push(isNull(projects.deletedAt));
    const [project] = await this.db.select().from(projects).where(and(...conditions)).limit(1);
    if (!project) throw new ApiError("PROJECT_NOT_FOUND", "项目不存在。", 404);
    return project;
  }

  async touchRecent(auth: AuthContext, projectId: string) {
    const now = new Date();
    await this.db
      .insert(projectRecents)
      .values({
        tenantId: auth.tenantId,
        userId: auth.userId,
        projectId,
        lastViewedAt: now,
        createdBy: auth.userId,
        updatedBy: auth.userId,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [projectRecents.userId, projectRecents.projectId],
        set: {
          lastViewedAt: now,
          updatedBy: auth.userId,
          updatedAt: now,
        },
      });
  }
}
