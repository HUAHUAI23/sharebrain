import { type AuthContext } from "@sharebrain/contracts";
import { projects, searchItems, documents, documentFolders } from "@sharebrain/db/schema";
import { tokenizeQueryTerms } from "@sharebrain/knowledge";
import { and, desc, eq, ilike, isNull, or, sql } from "drizzle-orm";

import { toIso } from "../shared/serializers";

import type { DatabaseClient } from "@sharebrain/db";

export class SearchService {
  constructor(private readonly db: DatabaseClient) {}

  async search(auth: AuthContext, query: string, folderId?: string, documentsOnly = false) {
    const terms = tokenizeQueryTerms(query);
    const rows =
      terms.length === 0
        ? await this.searchItemsBy(auth, query, null, folderId, documentsOnly)
        : await this.rankedSearch(auth, query, terms, folderId, documentsOnly);

    return Promise.all(
      rows.map(async ({ item, projectName }) => ({
        projectName,
        id: item.id,
        entityType: item.entityType,
        entityId: item.entityId,
        projectId: item.projectId,
        documentId: item.documentId,
        blockId: item.blockId,
        title: item.title,
        path: item.pathText,
        breadcrumb: item.documentId ? await this.getBreadcrumb(auth, item.documentId) : [],
        snippet: item.content.slice(0, 240),
        updatedAt: toIso(item.updatedAt),
      })),
    );
  }

  // 先按全词匹配保精度，召不到再放宽到任一词，避免多词查询静默返回空列表。
  private async rankedSearch(
    auth: AuthContext,
    query: string,
    terms: string[],
    folderId?: string,
    documentsOnly = false,
  ) {
    const all = await this.searchItemsBy(auth, query, terms.join(" & "), folderId, documentsOnly);
    if (all.length > 0 || terms.length < 2) return all;
    return this.searchItemsBy(auth, query, terms.join(" | "), folderId, documentsOnly);
  }

  private async searchItemsBy(
    auth: AuthContext,
    query: string,
    tsQuery: string | null,
    folderId?: string,
    documentsOnly = false,
  ) {
    const pattern = `%${query.slice(0, 200)}%`;
    const rank = sql<number>`ts_rank_cd(${searchItems.searchVector}, to_tsquery('simple', ${tsQuery || "__empty__"}))`;
    return this.db
      .select({ item: searchItems, rank, projectName: projects.name })
      .from(searchItems)
      .innerJoin(projects, eq(searchItems.projectId, projects.id))
      .leftJoin(documents, eq(searchItems.documentId, documents.id))
      .where(
        and(
          eq(searchItems.tenantId, auth.tenantId),
          isNull(searchItems.deletedAt),
          eq(projects.tenantId, auth.tenantId),
          eq(projects.status, "active"),
          isNull(projects.deletedAt),
          ...(documentsOnly ? [eq(searchItems.entityType, "document"), isNull(documents.deletedAt)] : []),
          ...(folderId ? [eq(documents.folderId, folderId), isNull(documents.deletedAt)] : []),
          tsQuery
            ? sql`${searchItems.searchVector} @@ to_tsquery('simple', ${tsQuery})`
            : or(
                ilike(searchItems.title, pattern),
                ilike(searchItems.content, pattern),
                ilike(searchItems.pathText, pattern),
              ),
        ),
      )
      .orderBy(desc(rank), desc(searchItems.updatedAt))
      .limit(30);
  }

  private async getBreadcrumb(auth: AuthContext, documentId: string) {
    const [document] = await this.db
      .select({ folderId: documents.folderId })
      .from(documents)
      .where(and(eq(documents.id, documentId), eq(documents.tenantId, auth.tenantId), isNull(documents.deletedAt)))
      .limit(1);
    const names: string[] = [];
    const seen = new Set<string>();
    let folderId = document?.folderId ?? null;
    while (folderId && !seen.has(folderId)) {
      seen.add(folderId);
      const [folder] = await this.db
        .select({ name: documentFolders.name, parentFolderId: documentFolders.parentFolderId })
        .from(documentFolders)
        .where(
          and(
            eq(documentFolders.id, folderId),
            eq(documentFolders.tenantId, auth.tenantId),
            isNull(documentFolders.deletedAt),
          ),
        )
        .limit(1);
      if (!folder) break;
      names.unshift(folder.name);
      folderId = folder.parentFolderId;
    }
    return names;
  }
}
