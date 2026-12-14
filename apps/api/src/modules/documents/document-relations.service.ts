import { replaceDocumentLinks } from "@sharebrain/db";
import { createDocumentRelationRequestSchema, type AuthContext } from "@sharebrain/contracts";
import { documents, documentVersions, knowledgeEdges, projects } from "@sharebrain/db/schema";
import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";

import { ApiError } from "../../app/api-error";
import { parseJson } from "../../app/validation";
import { assertProjectEditor, ensureProjectForRead, ensureProjectIsActive } from "../projects/project-access";

import type { DatabaseClient } from "@sharebrain/db";

export class DocumentRelationsService {
  constructor(private readonly db: DatabaseClient) {}

  async list(auth: AuthContext, documentId: string) {
    const source = await this.ensureDocument(auth, documentId);
    const edges = await this.db
      .select()
      .from(knowledgeEdges)
      .where(
        and(
          eq(knowledgeEdges.tenantId, auth.tenantId),
          eq(knowledgeEdges.sourceType, "document"),
          eq(knowledgeEdges.targetType, "document"),
          or(eq(knowledgeEdges.sourceId, source.id), eq(knowledgeEdges.targetId, source.id)),
          isNull(knowledgeEdges.deletedAt),
          eq(knowledgeEdges.status, "active"),
          inArray(knowledgeEdges.relation, ["links", "similar_to"]),
        ),
      );
    if (!edges.length) return [];
    const otherId = (edge: (typeof edges)[number]) =>
      edge.sourceId === source.id ? edge.targetId : edge.sourceId;
    const targets = await this.db
      .select({
        id: documents.id,
        title: documents.title,
        projectId: documents.projectId,
        projectName: projects.name,
      })
      .from(documents)
      .innerJoin(projects, eq(projects.id, documents.projectId))
      .where(
        and(
          inArray(documents.id, edges.map(otherId)),
          eq(documents.tenantId, auth.tenantId),
          eq(projects.tenantId, auth.tenantId),
          isNull(documents.deletedAt),
          isNull(projects.deletedAt),
        ),
      );
    const byId = new Map(targets.map((t) => [t.id, t]));
    return edges.flatMap((edge) => {
      const target = byId.get(otherId(edge));
      if (!target) return [];
      return [
        {
          id: edge.id,
          sourceDocumentId: source.id,
          targetDocumentId: target.id,
          direction:
            edge.relation === "similar_to" ? "both" : edge.sourceId === source.id ? "outgoing" : "incoming",
          relation: edge.relation,
          origin: edge.origin,
          weight: edge.weight,
          evidence: edge.evidence,
          targetTitle: target.title,
          targetProjectId: target.projectId,
          targetProjectName: target.projectName,
        },
      ];
    });
  }

  async create(auth: AuthContext, documentId: string, input: unknown) {
    assertProjectEditor(auth);
    const source = await this.ensureDocument(auth, documentId, true);
    const payload = parseJson(createDocumentRelationRequestSchema, input);
    if (payload.targetDocumentId === source.id)
      throw new ApiError("DOCUMENT_RELATION_SELF", "文档不能关联到自身。", 422);
    const target = await this.ensureDocument(auth, payload.targetDocumentId);
    const now = new Date();
    const [edge] = await this.db
      .insert(knowledgeEdges)
      .values({
        tenantId: auth.tenantId,
        sourceType: "document",
        sourceId: source.id,
        sourceProjectId: source.projectId,
        targetType: "document",
        targetId: target.id,
        targetProjectId: target.projectId,
        relation: "links",
        weight: 1,
        origin: "user",
        status: "active",
        evidence: payload.evidence,
        computedAt: now,
        createdBy: auth.userId,
        updatedBy: auth.userId,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          knowledgeEdges.tenantId,
          knowledgeEdges.sourceType,
          knowledgeEdges.sourceId,
          knowledgeEdges.targetType,
          knowledgeEdges.targetId,
          knowledgeEdges.relation,
        ],
        set: {
          origin: "user",
          status: "active",
          evidence: payload.evidence,
          computedAt: now,
          updatedBy: auth.userId,
          updatedAt: now,
        },
      })
      .returning();
    if (!edge) throw new ApiError("DOCUMENT_RELATION_CREATE_FAILED", "文档关系创建失败。", 500);
    return {
      id: edge.id,
      direction: "outgoing",
      sourceDocumentId: source.id,
      targetDocumentId: target.id,
      relation: "links",
      origin: "user",
      weight: edge.weight,
      evidence: edge.evidence,
      targetTitle: target.title,
      targetProjectId: target.projectId,
      targetProjectName: target.projectName,
    };
  }

  async remove(auth: AuthContext, documentId: string, relationId: string) {
    assertProjectEditor(auth);
    const source = await this.ensureDocument(auth, documentId, true);
    return this.db.transaction(async (tx) => {
      const [edge] = await tx
        .update(knowledgeEdges)
        .set({ status: "rejected", updatedBy: auth.userId, updatedAt: new Date() })
        .where(
          and(
            eq(knowledgeEdges.id, relationId),
            eq(knowledgeEdges.tenantId, auth.tenantId),
            eq(knowledgeEdges.sourceType, "document"),
            eq(knowledgeEdges.sourceId, source.id),
            eq(knowledgeEdges.relation, "links"),
            eq(knowledgeEdges.origin, "user"),
          ),
        )
        .returning({ id: knowledgeEdges.id });
      if (!edge) throw new ApiError("DOCUMENT_RELATION_NOT_FOUND", "文档关系不存在。", 404);
      // The edge identity is shared. When the manual link is removed, a link still in the body must remain.
      const [version] = await tx
        .select({ plateJson: documentVersions.plateJson })
        .from(documentVersions)
        .where(
          and(
            eq(documentVersions.tenantId, auth.tenantId),
            eq(documentVersions.documentId, source.id),
            isNull(documentVersions.deletedAt),
          ),
        )
        .orderBy(desc(documentVersions.versionNo))
        .limit(1);
      if (version)
        await replaceDocumentLinks(tx, {
          tenantId: auth.tenantId,
          documentId: source.id,
          projectId: source.projectId,
          actorId: auth.userId,
          now: new Date(),
          plateJson: version.plateJson,
        });
      return { id: edge.id, deleted: true };
    });
  }

  private async ensureDocument(auth: AuthContext, documentId: string, write = false) {
    const [document] = await this.db
      .select()
      .from(documents)
      .where(and(eq(documents.id, documentId), eq(documents.tenantId, auth.tenantId), isNull(documents.deletedAt)))
      .limit(1);
    if (!document) throw new ApiError("DOCUMENT_NOT_FOUND", "文档不存在。", 404);
    const project = await (write ? ensureProjectIsActive : ensureProjectForRead)(
      this.db,
      auth,
      document.projectId,
    );
    return { ...document, projectName: project.name };
  }
}
