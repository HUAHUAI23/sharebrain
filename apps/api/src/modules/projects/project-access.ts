import type { AuthContext } from "@sharebrain/contracts";
import { projects } from "@sharebrain/db/schema";
import { and, eq, isNull } from "drizzle-orm";

import { ApiError } from "../../app/api-error";

import type { DatabaseClient } from "@sharebrain/db";

export function assertProjectEditor(auth: AuthContext) {
  if (auth.role === "viewer" || auth.role === "auditor") {
    throw new ApiError("FORBIDDEN", "当前账号没有编辑权限。", 403);
  }
}

export async function ensureProjectForRead(db: DatabaseClient, auth: AuthContext, projectId: string) {
  const [project] = await db.select().from(projects).where(and(
    eq(projects.id, projectId), eq(projects.tenantId, auth.tenantId), isNull(projects.deletedAt),
  )).limit(1);
  if (!project) throw new ApiError("PROJECT_NOT_FOUND", "项目不存在或已移入回收站。", 404);
  return project;
}

export async function ensureProjectIsActive(db: DatabaseClient, auth: AuthContext, projectId: string) {
  const project = await ensureProjectForRead(db, auth, projectId);
  if (project.status !== "active") throw new ApiError("PROJECT_ARCHIVED", "项目已归档，只能查看。", 409);
  return project;
}
