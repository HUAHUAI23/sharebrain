import { OpenAPIHono } from "@hono/zod-openapi";

import type { AppEnv } from "../../app/types";
import { ProjectsService } from "./projects.service";

export function createProjectsRoutes() {
  const app = new OpenAPIHono<AppEnv>();

  app.get("/api/me/recents", async (context) => {
    const service = new ProjectsService(context.var.db, context.var.env);
    return context.json({ items: await service.listRecents(context.var.auth) });
  });

  app.get("/api/projects", async (context) => {
    const service = new ProjectsService(context.var.db, context.var.env);
    return context.json({ items: await service.list(context.var.auth, context.req.query("status") ?? "active") });
  });

  app.post("/api/projects", async (context) => {
    const service = new ProjectsService(context.var.db, context.var.env);
    return context.json(await service.create(context.var.auth, await context.req.json()), 201);
  });

  app.get("/api/projects/:projectId", async (context) => {
    const service = new ProjectsService(context.var.db, context.var.env);
    return context.json(await service.get(context.var.auth, context.req.param("projectId")));
  });

  app.patch("/api/projects/:projectId", async (context) => {
    const service = new ProjectsService(context.var.db, context.var.env);
    return context.json(await service.update(context.var.auth, context.req.param("projectId"), await context.req.json()));
  });

  app.delete("/api/projects/:projectId", async (context) => {
    const service = new ProjectsService(context.var.db, context.var.env);
    return context.json(await service.softDelete(context.var.auth, context.req.param("projectId")));
  });

  app.post("/api/projects/:projectId/archive", async (context) => {
    const service = new ProjectsService(context.var.db, context.var.env);
    return context.json(await service.archive(context.var.auth, context.req.param("projectId"), await context.req.json().catch(() => ({}))));
  });

  app.delete("/api/projects/:projectId/permanent", async (context) => {
    const service = new ProjectsService(context.var.db, context.var.env);
    return context.json(await service.purge(context.var.auth, context.req.param("projectId"), await context.req.json()));
  });

  app.post("/api/projects/:projectId/restore", async (context) => {
    const service = new ProjectsService(context.var.db, context.var.env);
    return context.json(await service.restore(context.var.auth, context.req.param("projectId")));
  });

  return app;
}
