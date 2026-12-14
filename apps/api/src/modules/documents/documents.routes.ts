import { OpenAPIHono } from "@hono/zod-openapi";

import type { AppEnv } from "../../app/types";
import { DocumentsService } from "./documents.service";
import { DocumentFoldersService } from "./document-folders.service";
import { DocumentRelationsService } from "./document-relations.service";

export function createDocumentsRoutes() {
  const app = new OpenAPIHono<AppEnv>();

  app.get("/api/projects/:projectId/documents", async (context) => {
    const service = new DocumentsService(context.var.db, context.var.env);
    return context.json({
      items: await service.listByProject(
        context.var.auth,
        context.req.param("projectId"),
        context.req.query("moduleId"),
        context.req.query("moduleRecordId"),
        context.req.query("folderId"),
      ),
    });
  });

  app.get("/api/projects/:projectId/modules/:moduleId/tree-documents", async (context) => {
    const service = new DocumentFoldersService(context.var.db);
    return context.json({
      items: await service.treeDocuments(
        context.var.auth,
        context.req.param("projectId"),
        context.req.param("moduleId"),
      ),
    });
  });

  app.post("/api/projects/:projectId/modules/:moduleId/tree-order", async (context) => {
    const service = new DocumentFoldersService(context.var.db);
    return context.json(
      await service.reorder(
        context.var.auth,
        context.req.param("projectId"),
        context.req.param("moduleId"),
        await context.req.json(),
      ),
    );
  });

  app.get("/api/projects/:projectId/folders", async (context) => {
    const moduleId = context.req.query("moduleId");
    if (!moduleId) return context.json({ items: [] }, 400);
    const service = new DocumentFoldersService(context.var.db);
    return context.json({ items: await service.list(context.var.auth, context.req.param("projectId"), moduleId) });
  });

  app.post("/api/projects/:projectId/folders", async (context) => {
    const service = new DocumentFoldersService(context.var.db);
    return context.json(
      await service.create(context.var.auth, context.req.param("projectId"), await context.req.json()),
      201,
    );
  });

  app.patch("/api/document-folders/:folderId", async (context) => {
    const service = new DocumentFoldersService(context.var.db);
    return context.json(
      await service.rename(context.var.auth, context.req.param("folderId"), await context.req.json()),
    );
  });

  app.post("/api/document-folders/:folderId/move", async (context) => {
    const service = new DocumentFoldersService(context.var.db);
    return context.json(
      await service.move(context.var.auth, context.req.param("folderId"), await context.req.json()),
    );
  });

  app.delete("/api/document-folders/:folderId", async (context) => {
    const service = new DocumentFoldersService(context.var.db);
    return context.json(await service.remove(context.var.auth, context.req.param("folderId")));
  });

  app.post("/api/documents/:documentId/move", async (context) => {
    const service = new DocumentFoldersService(context.var.db);
    return context.json(
      await service.moveDocument(context.var.auth, context.req.param("documentId"), await context.req.json()),
    );
  });

  app.get("/api/documents/:documentId/relations", async (context) => {
    const service = new DocumentRelationsService(context.var.db);
    return context.json({ items: await service.list(context.var.auth, context.req.param("documentId")) });
  });

  app.post("/api/documents/:documentId/relations", async (context) => {
    const service = new DocumentRelationsService(context.var.db);
    return context.json(
      await service.create(context.var.auth, context.req.param("documentId"), await context.req.json()),
      201,
    );
  });

  app.delete("/api/documents/:documentId/relations/:relationId", async (context) => {
    const service = new DocumentRelationsService(context.var.db);
    return context.json(
      await service.remove(context.var.auth, context.req.param("documentId"), context.req.param("relationId")),
    );
  });

  app.post("/api/projects/:projectId/documents", async (context) => {
    const service = new DocumentsService(context.var.db, context.var.env);
    return context.json(
      await service.create(context.var.auth, context.req.param("projectId"), await context.req.json()),
      201,
    );
  });

  app.get("/api/documents/:documentId/discussions", async (context) => {
    const service = new DocumentsService(context.var.db, context.var.env);
    return context.json(await service.getDiscussions(context.var.auth, context.req.param("documentId")));
  });

  app.post("/api/documents/:documentId/discussions/read", async (context) => {
    const service = new DocumentsService(context.var.db, context.var.env);
    return context.json(
      await service.markDiscussionsRead(
        context.var.auth,
        context.req.param("documentId"),
        await context.req.json(),
      ),
    );
  });

  app.get("/api/documents/:documentId", async (context) => {
    const service = new DocumentsService(context.var.db, context.var.env);
    const documentId = context.req.param("documentId");

    if (context.req.query("includeContent") === "false") {
      return context.json(await service.getMetadata(context.var.auth, documentId));
    }

    if (context.req.query("includeContent") === "preview") {
      return context.json(await service.getPreview(context.var.auth, documentId));
    }

    return context.json(await service.get(context.var.auth, documentId));
  });

  app.patch("/api/documents/:documentId", async (context) => {
    const service = new DocumentsService(context.var.db, context.var.env);
    return context.json(
      await service.update(context.var.auth, context.req.param("documentId"), await context.req.json()),
    );
  });

  app.delete("/api/documents/:documentId", async (context) => {
    const service = new DocumentsService(context.var.db, context.var.env);
    return context.json(await service.softDelete(context.var.auth, context.req.param("documentId")));
  });

  app.post("/api/documents/:documentId/restore", async (context) => {
    const service = new DocumentsService(context.var.db, context.var.env);
    return context.json(await service.restore(context.var.auth, context.req.param("documentId")));
  });

  return app;
}
