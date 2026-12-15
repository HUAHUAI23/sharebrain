import { ActionMenu, useActionDialog } from "../workspace/actions";
import { m } from "@sharebrain/i18n";
import { Button } from "@sharebrain/ui/components/button";
import { AccountMenu } from "../account/account-menu";
import { getFieldTypeLabel, getKindLabel } from "../modules/module-template-utils";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@sharebrain/ui/components/collapsible";
import {
  Dialog,
  DialogTitle,
  DialogDescription,
  DialogContent,
  DialogFooter,
} from "@sharebrain/ui/components/dialog";
import { NotionToolbar, NotionList, NotionListRow } from "@sharebrain/ui/components/notion";
import { Textarea } from "@sharebrain/ui/components/textarea";
import { Skeleton } from "@sharebrain/ui/components/skeleton";
import { toast } from "sonner";
import { Input } from "@sharebrain/ui/components/input";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Plus, BookOpenText, NotebookText, ChevronDown, LockKeyhole, Check } from "lucide-react";
import { useEffect, useState } from "react";

import { PageTitle } from "../../components/page-title";
import { apiRequest, queryKeys } from "../../lib/api-client";
import { ModuleKindPicker } from "../modules/module-kind-picker";
import { FieldEditorSheet } from "../modules/field-editor-sheet";
import type { FieldPayload } from "../modules/module-template-editor.types";
import type { ModulesResponse } from "../workspace/workspace-types";
import type { ModuleKind, ModuleField, ModuleTemplateField, Project, TenantMember } from "@sharebrain/contracts";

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
  const [creating, setCreating] = useState(false);
  const [kind, setKind] = useState<ModuleKind>("collection");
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
      toast.success(m.project_settings_saved());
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
      setCreating(false);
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
  const dirty = name.trim() !== project?.name || description.trim() !== (project?.description ?? "");
  return (
    <main className="min-h-dvh">
      <NotionToolbar className="justify-between px-3 sm:px-5">
        <Button
          variant="ghost"
          size="sm"
          className="min-w-0 shrink text-muted-foreground"
          aria-label={m.common_back_project()}
          onClick={onBack}
        >
          <ArrowLeft />
          <span className="truncate">{project?.name ?? m.common_back_project()}</span>
        </Button>
        <AccountMenu />
      </NotionToolbar>
      <div className="mx-auto w-full max-w-3xl px-4 pt-3 pb-24 sm:px-8 sm:pt-8">
        <PageTitle title={m.project_settings_title()} className="mb-4 sm:mb-6" />
        {project?.status === "archived" && (
          <p className="mb-4 text-sm text-muted-foreground">{m.project_archived_badge()}</p>
        )}
        {projectQuery.isError ? (
          <Button variant="outline" onClick={() => void projectQuery.refetch()}>
            {m.common_retry()}
          </Button>
        ) : !project ? (
          <Skeleton className="h-40" />
        ) : (
          <form
            className="grid gap-2 sm:gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (canEdit && dirty && name.trim() && !save.isPending) save.mutate();
            }}
          >
            <div className="flex min-h-9 items-center justify-between border-b border-border-subtle pb-2">
              <h2 className="text-sm font-semibold">{m.project_settings_general()}</h2>
              {canEdit && (
                <Button
                  type="submit"
                  variant={dirty ? "default" : "outline"}
                  size="sm"
                  disabled={save.isPending || !dirty || !name.trim()}
                >
                  <Check />
                  {m.common_save()}
                </Button>
              )}
            </div>
            <label className="grid gap-1.5 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]">
              <span className="text-muted-foreground sm:pt-1.5">{m.project_settings_name()}</span>
              <Input
                className="h-9 border-border bg-background hover:bg-muted"
                value={name}
                disabled={!canEdit || save.isPending}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
              />
            </label>
            <label className="grid gap-1.5 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]">
              <span className="text-muted-foreground sm:pt-1.5">{m.project_settings_description_field()}</span>
              <Textarea
                className="min-h-16 sm:min-h-18 resize-y border-border px-2.5 text-sm shadow-none hover:bg-muted focus-visible:bg-background focus-visible:ring-2 focus-visible:ring-(--ring-soft)"
                value={description}
                disabled={!canEdit || save.isPending}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={2000}
              />
            </label>
            {save.isError && (
              <span role="alert" className="text-xs text-destructive">
                {m.project_action_error()}
              </span>
            )}
          </form>
        )}
        <section className="mt-5 sm:mt-9">
          <div className="mb-1 flex items-center justify-between gap-2 border-b border-border-subtle pb-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              {m.project_settings_modules()}
              <span className="font-normal text-muted-foreground">{modulesQuery.data && modules.length}</span>
            </h2>
            {canEdit && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  create.reset();
                  setKind("collection");
                  setModuleName("");
                  setCreating(true);
                }}
              >
                <Plus />
                {m.project_settings_module_add()}
              </Button>
            )}
          </div>
          {modulesQuery.isPending && <Skeleton className="my-3 h-16" />}
          <NotionList className="grid-cols-1 divide-y divide-border-subtle">
            {modules.map((module) => {
              const timeline = module.kind === "timeline";
              const Icon = timeline ? NotebookText : BookOpenText;
              return (
                <Collapsible key={module.id} className="min-w-0 sm:py-1">
                  <NotionListRow className="grid-cols-[1.25rem_minmax(0,1fr)_auto] items-start gap-2 px-1 py-2.5 sm:gap-3">
                    <Icon className="mt-0.5 size-4 text-muted-foreground" aria-hidden />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <h3 className="min-w-0 break-all text-sm font-semibold">{module.name}</h3>
                        {module.isSystemFixed && (
                          <span
                            className="inline-flex items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 text-xs text-muted-foreground"
                            title={m.project_settings_fixed_module()}
                          >
                            <LockKeyhole className="size-3" />
                            {m.project_fixed()}
                          </span>
                        )}
                        <span className="text-xs text-muted-foreground sm:ml-auto">
                          {getKindLabel(module.kind)}
                        </span>
                      </div>
                      {module.description && (
                        <p className="mt-1 text-xs leading-5 text-muted-foreground wrap-anywhere">
                          {module.description}
                        </p>
                      )}
                      {timeline && (
                        <CollapsibleTrigger asChild>
                          <Button
                            size="xs"
                            variant="ghost"
                            className="group -ml-1.5 mt-1 text-muted-foreground"
                            aria-label={m.project_fields_toggle({ name: module.name })}
                          >
                            <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" />
                            {m.project_settings_module_fields()} · {module.fields.length}
                          </Button>
                        </CollapsibleTrigger>
                      )}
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
                  </NotionListRow>
                  {timeline && (
                    <CollapsibleContent className="ml-7 mb-2 rounded-md bg-muted/60 p-2 sm:ml-9">
                      {module.fields.map((field) => (
                        <div
                          key={field.id}
                          className="flex min-h-8 items-center justify-between gap-2 px-1 text-sm"
                        >
                          <span className="truncate">
                            {field.label} · {getFieldTypeLabel(field.type)}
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
                    </CollapsibleContent>
                  )}
                </Collapsible>
              );
            })}
          </NotionList>
          {canEdit && (
            <>
              {!!disabled.data?.items.length && (
                <h3 className="mt-4 mb-2 text-xs font-medium text-muted-foreground">{m.project_disabled()}</h3>
              )}
              {disabled.data?.items.map((item) => (
                <div
                  className="flex items-center justify-between gap-2 text-sm text-muted-foreground"
                  key={item.id}
                >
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
              <Dialog
                open={creating}
                onOpenChange={(open) => {
                  if (!create.isPending) setCreating(open);
                }}
              >
                <DialogContent className="sm:max-w-sm" showCloseButton={!create.isPending}>
                  <DialogTitle>{m.project_settings_module_add()}</DialogTitle>
                  <DialogDescription>{m.project_scope_hint()}</DialogDescription>
                  <form
                    className="grid min-w-0 gap-4"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (moduleName.trim() && !create.isPending) create.mutate();
                    }}
                  >
                    <label className="grid gap-2 text-sm">
                      {m.project_settings_module_new()}
                      <Input
                        autoFocus
                        maxLength={120}
                        disabled={create.isPending}
                        value={moduleName}
                        onChange={(e) => setModuleName(e.target.value)}
                      />
                    </label>
                    <ModuleKindPicker value={kind} onChange={setKind} disabled={create.isPending} />
                    {create.isError && (
                      <p role="alert" className="text-sm text-destructive">
                        {create.error.message}
                      </p>
                    )}
                    <DialogFooter>
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={create.isPending}
                        onClick={() => setCreating(false)}
                      >
                        {m.common_cancel()}
                      </Button>
                      <Button type="submit" disabled={create.isPending || !moduleName.trim()}>
                        {m.project_settings_module_add()}
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            </>
          )}
          {(update.isError || removeField.isError || modulesQuery.isError || disabled.isError) && (
            <p role="alert" className="text-sm text-destructive">
              {m.project_action_error()}
            </p>
          )}
          {dialog}
        </section>
      </div>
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
