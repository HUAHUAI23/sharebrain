import { and, eq, inArray, isNull } from "drizzle-orm";
import { documents, knowledgeEdges } from "./schema";
import type { DatabaseClient } from "./client";

export function extractDocumentLinkTargets(
  value: unknown,
): Array<{ href: string; targetId: string; blockId?: string }> {
  const links: Array<{ href: string; targetId: string; blockId?: string }> = [];
  const uuid = "([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})";
  const patterns = [
    new RegExp(`/documents/${uuid}(?:[/?#]|$)`, "i"),
    new RegExp(`[?&]documentId=${uuid}(?:&|$)`, "i"),
    new RegExp(`^document://${uuid}$`, "i"),
  ];
  const visit = (node: unknown, parent?: string) => {
    if (Array.isArray(node)) {
      node.forEach((child) => visit(child, parent));
      return;
    }
    if (!node || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    const blockId = typeof record.id === "string" ? record.id : parent;
    for (const key of ["url", "href"]) {
      const href = record[key];
      if (typeof href !== "string") continue;
      const match = patterns.map((pattern) => pattern.exec(href)).find(Boolean);
      const targetId = match?.at(1);
      if (targetId) links.push({ ...(blockId ? { blockId } : {}), href, targetId: targetId.toLowerCase() });
    }
    visit(record.children, blockId);
  };
  visit(value);
  return links;
}

export async function replaceDocumentLinks(
  db: Pick<DatabaseClient, "delete" | "insert" | "select">,
  input: {
    tenantId: string;
    projectId: string;
    documentId: string;
    plateJson: unknown;
    actorId: string;
    now: Date;
  },
) {
  await db
    .delete(knowledgeEdges)
    .where(
      and(
        eq(knowledgeEdges.tenantId, input.tenantId),
        eq(knowledgeEdges.sourceType, "document"),
        eq(knowledgeEdges.sourceId, input.documentId),
        eq(knowledgeEdges.relation, "links"),
        eq(knowledgeEdges.origin, "parser"),
      ),
    );
  const links = new Map<string, { href: string; blockIds: string[] }>();
  for (const { href, targetId, blockId } of extractDocumentLinkTargets(input.plateJson)) {
    const link = links.get(targetId) ?? { href, blockIds: [] as string[] };
    if (blockId && !link.blockIds.includes(blockId)) link.blockIds.push(blockId);
    links.set(targetId, link);
  }
  if (links.size === 0) return;
  const targets = await db
    .select({ id: documents.id, projectId: documents.projectId })
    .from(documents)
    .where(
      and(
        eq(documents.tenantId, input.tenantId),
        inArray(documents.id, [...links.keys()]),
        isNull(documents.deletedAt),
      ),
    );
  for (const target of targets) {
    if (target.id === input.documentId) continue;
    await db
      .insert(knowledgeEdges)
      .values({
        tenantId: input.tenantId,
        sourceType: "document",
        sourceId: input.documentId,
        sourceProjectId: input.projectId,
        targetType: "document",
        targetId: target.id,
        targetProjectId: target.projectId,
        relation: "links",
        weight: 1,
        origin: "parser",
        status: "active",
        evidence: { kind: "link", ...links.get(target.id) },
        computedAt: input.now,
        createdBy: input.actorId,
        updatedBy: input.actorId,
        createdAt: input.now,
        updatedAt: input.now,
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
          status: "active",
          origin: "parser",
          evidence: { kind: "link", ...links.get(target.id) },
          updatedAt: input.now,
          updatedBy: input.actorId,
        },
        setWhere: eq(knowledgeEdges.status, "rejected"),
      });
  }
}
