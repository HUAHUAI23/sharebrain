import { ActionMenu, useActionDialog } from "../workspace/actions";
import { m } from "@sharebrain/i18n";
import { Button } from "@sharebrain/ui/components/button";
import { Input } from "@sharebrain/ui/components/input";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Plus } from "lucide-react";
import { useEffect, useState } from "react";

import { PageTitle } from "../../components/page-title";
import { apiRequest, queryKeys } from "../../lib/api-client";
import { FieldEditorSheet } from "../modules/field-editor-sheet";
import type { FieldPayload } from "../modules/module-template-editor.types";
import type { ModulesResponse } from "../workspace/workspace-types";
import type { ModuleField, ModuleTemplateField, Project, TenantMember } from "@sharebrain/contracts";

export function ProjectSettingsView({ projectId, onBack }: { projectId: string; onBack: () => void }) {
  const client = useQueryClient();
  const projectQuery = useQuery({
    queryKey: queryKeys.project(projectId),
    queryFn: () => apiRequest<Project>(`/api/projects/${projectId}`),
  });
  const modulesQuery = useQuery({
    queryKey: queryKeys.modules(projectId),
    queryFn: () => apiRequest<ModulesResponse>(`/api/projects/${projectId}/modules`),
  });
  const membersQuery = useQuery({
    queryKey: queryKeys.members,
    queryFn: () => apiRequest<{ items: TenantMember[] }>("/api/members"),
  });
  const { ask, dialog } = useActionDialog();
  const [kind, setKind] = useState("collection");
  const root = "/api/projects/" + projectId + "/modules";
  const disabled = useQuery({
    queryKey: [...queryKeys.modules(projectId), "disabled"],
    queryFn: () => apiRequest<{ items: { id: string; name: string }[] }>(root + "/disabled"),
  });
  const project = projectQuery.data;
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [moduleName, setModuleName] = useState("");
  const [editingField, setEditingField] = useState<{ moduleId: string; field: ModuleField | null } | null>(null);
  useEffect(() => {
    if (project) {
      setName(project.name);
      setDescription(project.description ?? "");
    }
  }, [project?.id, project?.name, project?.description]);
  const save = useMutation({
    mutationFn: () =>
      apiRequest(`/api/projects/${projectId}`, {
        method: "PATCH",
        body: { name, description: description || null },
      }),
    onSuccess: async () => {
      await Promise.all(
        [queryKeys.projects, queryKeys.recents, ["search"]].map((queryKey) =>
          client.invalidateQueries({ queryKey }),
        ),
      );
    },
  });
  const create = useMutation({
    mutationFn: () =>
      apiRequest(`/api/projects/${projectId}/modules`, {
        method: "POST",
        body: { name: moduleName.trim(), kind },
      }),
    onSuccess: async () => {
      setModuleName("");
      await client.invalidateQueries({ queryKey: queryKeys.modules(projectId) });
    },
  });
  const update = useMutation({
    mutationFn: ({ path, method, body }: { path: string; method: "POST" | "PATCH" | "DELETE"; body?: unknown }) =>
      apiRequest(root + path, { method, body }),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.modules(projectId) }),
  });
  const modules = modulesQuery.data?.items ?? [];
  function ordering(rows: { id: string }[], id: string, path: string, group = rows) {
    const index = group.findIndex((row) => row.id === id);
    return [-1, 1].map((step) => {
      const other = group[index + step];
      return {
        label: step === -1 ? m.common_move_up() : m.common_move_down(),
        disabled: !other || update.isPending,
        run: () => {
          if (!other) return;
          const ids = rows.map((row) => (row.id === id ? other.id : row.id === other.id ? id : row.id));
          update.mutate({ path, method: "POST", body: { ids } });
        },
      };
    });
  }
  const saveField = useMutation({
    mutationFn: ({ moduleId, payload }: { moduleId: string; payload: FieldPayload }) =>
      apiRequest(`/api/projects/${projectId}/modules/${moduleId}/fields`, { method: "POST", body: payload }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: queryKeys.modules(projectId) });
    },
  });
  const removeField = useMutation({
    mutationFn: ({ moduleId, fieldId }: { moduleId: string; fieldId: string }) =>
      apiRequest(`/api/projects/${projectId}/modules/${moduleId}/fields/${fieldId}`, { method: "DELETE" }),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.modules(projectId) }),
  });
  const canEdit = Boolean(project?.capabilities?.canManageModules);
  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-8">
      <Button variant="ghost" size="sm" className="mb-4 -ml-2" onClick={onBack}>
        <ArrowLeft />
        {m.common_back_project()}
      </Button>
      <PageTitle title={m.project_settings_title()} description={m.project_settings_description()} />
      {project?.status === "archived" ? (
        <p className="mb-4 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
          {m.project_archived_badge()}
        </p>
      ) : null}
      <section className="mb-8 rounded-lg border border-border-subtle p-4 sm:p-5">
        <h2 className="mb-4 text-sm font-semibold">{m.project_settings_general()}</h2>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <label className="grid gap-1 text-xs text-muted-foreground">
            {m.project_settings_name()}
            <Input
              value={name}
              disabled={!canEdit}
              onChange={(event) => setName(event.target.value)}
              maxLength={120}
            />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            {m.project_settings_description_field()}
            <textarea
              className="min-h-20 resize-y rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
              value={description}
              disabled={!canEdit}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={2000}
            />
          </label>
          {canEdit ? (
            <div>
              <Button type="submit" size="sm" disabled={save.isPending || !name.trim()}>
                {m.common_save()}
              </Button>
              {save.isError ? (
                <span role="alert" className="ml-2 text-xs text-destructive">
                  {m.project_action_error()}
                </span>
              ) : null}
            </div>
          ) : null}
        </form>
      </section>
      <section className="rounded-lg border border-border-subtle p-4 sm:p-5">
        <h2 className="mb-1 text-sm font-semibold">{m.project_settings_modules()}</h2>
        <p className="mb-4 text-xs text-muted-foreground">{m.project_settings_modules_help()}</p>
        <div className="divide-y divide-border-subtle">
          {modules.map((module) => (
            <div key={module.id} className="py-3">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-medium">{module.name}</h3>
                  <p className="break-words text-xs text-muted-foreground">
                    {module.kind === "timeline" ? m.module_timeline_label() : m.module_collection_label()}
                    {module.isSystemFixed ? " · " + m.project_settings_fixed_module() : ""}
                    {module.description ? " · " + module.description : ""}
                  </p>
                </div>
                {canEdit && (
                  <ActionMenu
                    name={module.name}
                    items={[
                      {
                        label: m.workspace_edit(),
                        run: () =>
                          ask({
                            title: m.workspace_edit(),
                            description: m.project_settings_module_rename(),
                            initial: module.name,
                            detail: module.description ?? "",
                            submit: (name, description) =>
                              update.mutateAsync({
                                path: "/" + module.id,
                                method: "PATCH",
                                body: { name, description },
                              }),
                          }),
                      },
                      ...ordering(
                        modules,
                        module.id,
                        "/reorder",
                        modules.filter((other) => other.isSystemFixed === module.isSystemFixed),
                      ),
                      !module.isSystemFixed && {
                        label: m.workspace_disable(),
                        danger: true,
                        run: () =>
                          ask({
                            title: m.workspace_disable(),
                            description: module.name + "\n" + m.workspace_disable_help(),
                            danger: true,
                            submit: () => update.mutateAsync({ path: "/" + module.id, method: "DELETE" }),
                          }),
                      },
                    ]}
                  />
                )}
              </div>
              {module.kind === "timeline" && (
                <div className="ml-2 mt-2 border-l pl-3">
                  <p className="text-xs text-muted-foreground">{m.project_settings_module_fields()}</p>
                  {module.fields.map((field) => (
                    <div key={field.id} className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate">
                        {field.label} · {field.type}
                      </span>
                      {canEdit && (
                        <ActionMenu
                          name={field.label}
                          items={[
                            {
                              label: m.workspace_edit(),
                              run: () => setEditingField({ moduleId: module.id, field }),
                            },
                            ...ordering(module.fields, field.id, "/" + module.id + "/fields/reorder"),
                            {
                              label: m.editor_menu_delete(),
                              danger: true,
                              run: () =>
                                ask({
                                  title: m.editor_menu_delete(),
                                  description: m.common_delete_named({ name: field.label }),
                                  danger: true,
                                  submit: () =>
                                    removeField.mutateAsync({ moduleId: module.id, fieldId: field.id }),
                                }),
                            },
                          ]}
                        />
                      )}
                    </div>
                  ))}
                  {canEdit && (
                    <Button
                      size="sm"
                      className="mt-2"
                      variant="outline"
                      onClick={() => setEditingField({ moduleId: module.id, field: null })}
                    >
                      <Plus />
                      {m.field_create_title()}
                    </Button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
        {canEdit && (
          <>
            {disabled.data?.items.map((item) => (
              <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground" key={item.id}>
                <span className="truncate">{item.name}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => update.mutate({ path: "/" + item.id + "/enable", method: "POST" })}
                >
                  {m.workspace_enable()}
                </Button>
              </div>
            ))}
            <form
              className="mt-3 flex flex-wrap gap-2 border-t pt-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (moduleName.trim()) create.mutate();
              }}
            >
              <Input
                className="min-w-0 basis-full sm:flex-1"
                maxLength={120}
                value={moduleName}
                onChange={(e) => setModuleName(e.target.value)}
                placeholder={m.project_settings_module_new()}
                aria-label={m.project_settings_module_new()}
              />
              <select
                aria-label={m.workspace_kind()}
                className="rounded-md border bg-background px-2 text-sm"
                value={kind}
                onChange={(e) => setKind(e.target.value)}
              >
                <option value="collection">{m.module_collection_label()}</option>
                <option value="timeline">{m.module_timeline_label()}</option>
              </select>
              <Button type="submit" size="sm" disabled={create.isPending || !moduleName.trim()}>
                <Plus />
                {m.project_settings_module_add()}
              </Button>
            </form>
          </>
        )}
        {(create.isError || update.isError || removeField.isError || modulesQuery.isError) && (
          <p role="alert" className="text-sm text-destructive">
            {m.project_action_error()}
          </p>
        )}
        {dialog}
      </section>
      <FieldEditorSheet
        open={editingField !== null}
        onOpenChange={(open) => {
          if (!open) setEditingField(null);
        }}
        field={editingField?.field ? toTemplateField(editingField.field) : undefined}
        members={membersQuery.data?.items ?? []}
        isSaving={saveField.isPending}
        error={saveField.isError ? m.project_action_error() : null}
        onEdit={() => saveField.reset()}
        onSave={async (payload) => {
          if (editingField) await saveField.mutateAsync({ moduleId: editingField.moduleId, payload });
        }}
      />
    </main>
  );
}

function toTemplateField(field: ModuleField): ModuleTemplateField {
  const { moduleId: _moduleId, ...templateField } = field;
  return templateField;
}
