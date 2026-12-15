// 组合新项目模块配置的导航、编辑工作区与创建流程。
import { m } from "@sharebrain/i18n";
import { Button } from "@sharebrain/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sharebrain/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sharebrain/ui/components/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@sharebrain/ui/components/popover";
import { Input } from "@sharebrain/ui/components/input";
import {
  NotionEmpty,
  NotionList,
  NotionListRow,
  NotionText,
  NotionToolbar,
} from "@sharebrain/ui/components/notion";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  GripVertical,
  Info,
  MoreHorizontal,
  Plus,
  Search,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { ApiClientError, apiRequest, queryKeys } from "../../lib/api-client";
import { AccountMenu } from "../account/account-menu";
import { ModuleKindPicker } from "./module-kind-picker";
import { ModuleTemplateEditor } from "./module-template-editor";
import type { FieldPayload, TemplateUpdatePayload } from "./module-template-editor.types";
import { getKindLabel, slugifyKey } from "./module-template-utils";
import { getModuleTemplateIcon } from "./module-template-visual";

import type { ModuleKind, ModuleTemplate, TenantMember } from "@sharebrain/contracts";

type ModuleTemplatesViewProps = {
  selectedTemplateId?: string;
};

function TemplateListSection({
  title,
  filtering,
  items,
  selectedId,
  onSelect,
  onDropTemplate,
  onMoveTemplate,
}: {
  title: string;
  filtering: boolean;
  items: ModuleTemplate[];
  selectedId: string | undefined;
  onSelect: (templateId: string) => void;
  onDropTemplate: (draggedId: string, targetId: string) => void;
  onMoveTemplate: (templateId: string, offset: -1 | 1) => void;
}) {
  const [draggedId, setDraggedId] = useState<string>();
  if (!items.length) return null;
  return (
    <section className="grid min-w-0 grid-cols-1 gap-1">
      <h2 className="flex min-h-6 items-center px-2 text-xs font-semibold text-muted-foreground">{title}</h2>
      <NotionList className="min-w-0 grid-cols-1">
        {items.map((template, index) => {
          const Icon = getModuleTemplateIcon(template);
          return (
            <NotionListRow
              key={template.id}
              active={selectedId === template.id}
              className="group relative min-h-9 grid-cols-[minmax(0,1fr)_28px] gap-1 pr-1 pl-3 hover:bg-foreground/5 data-[active=true]:bg-foreground/8"
              draggable={!filtering && items.length > 1}
              onDragStart={() => setDraggedId(template.id)}
              onDragEnd={() => setDraggedId(undefined)}
              onDragOver={(event) => event.preventDefault()}
              onDrop={() => {
                if (!filtering && draggedId && draggedId !== template.id) onDropTemplate(draggedId, template.id);
                setDraggedId(undefined);
              }}
            >
              {!filtering && items.length > 1 && (
                <GripVertical
                  aria-hidden
                  className="absolute -left-1 size-3.5 cursor-grab text-muted-foreground opacity-0 group-hover:opacity-100"
                />
              )}
              <button
                type="button"
                title={template.name}
                aria-current={selectedId === template.id ? "page" : undefined}
                className="flex min-w-0 items-center gap-2.5 self-stretch rounded-sm py-1.5 text-left focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => onSelect(template.id)}
              >
                <Icon aria-hidden className="size-4 shrink-0 text-foreground/75" />
                <NotionText
                  title={template.name}
                  description={getKindLabel(template.kind)}
                  className="flex flex-1 flex-wrap items-center justify-between gap-x-2"
                  titleClassName={
                    selectedId === template.id
                      ? "min-w-16 flex-1 text-sm font-semibold"
                      : "min-w-16 flex-1 text-sm font-medium text-foreground/85"
                  }
                  descriptionClassName="shrink-0"
                />
              </button>
              {!filtering && items.length > 1 && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 max-md:opacity-100 pointer-coarse:opacity-100"
                      aria-label={`${m.common_reorder()} · ${template.name}`}
                    >
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent className="min-w-36 bg-popover" align="end">
                    <DropdownMenuItem disabled={index === 0} onSelect={() => onMoveTemplate(template.id, -1)}>
                      <ArrowUp />
                      {m.common_move_up()}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={index === items.length - 1}
                      onSelect={() => onMoveTemplate(template.id, 1)}
                    >
                      <ArrowDown />
                      {m.common_move_down()}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </NotionListRow>
          );
        })}
      </NotionList>
    </section>
  );
}

export function ModuleTemplatesView({ selectedTemplateId }: ModuleTemplatesViewProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [navOpen, setNavOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const navigation = useRef<HTMLElement>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const templates = useQuery({
    queryKey: queryKeys.moduleTemplates,
    queryFn: () => apiRequest<{ items: ModuleTemplate[] }>("/api/module-templates"),
  });
  const members = useQuery({
    queryKey: queryKeys.members,
    queryFn: () => apiRequest<{ items: TenantMember[] }>("/api/members"),
  });
  const items = useMemo(() => templates.data?.items ?? [], [templates.data?.items]);
  const fixedItems = useMemo(() => items.filter((template) => template.isSystemFixed), [items]);
  const customItems = useMemo(() => items.filter((template) => !template.isSystemFixed), [items]);
  const orderedItems = useMemo(() => [...fixedItems, ...customItems], [customItems, fixedItems]);
  const selectedTemplate = items.find((template) => template.id === selectedTemplateId) ?? items[0];

  const SelectedIcon = selectedTemplate && getModuleTemplateIcon(selectedTemplate);
  const search = filter.trim().toLocaleLowerCase();
  const matches = (item: ModuleTemplate) =>
    !search || [item.name, getKindLabel(item.kind)].some((value) => value.toLocaleLowerCase().includes(search));
  const groups = [
    { title: m.template_fixed_section(), all: fixedItems, visible: fixedItems.filter(matches) },
    { title: m.template_custom_section(), all: customItems, visible: customItems.filter(matches) },
  ];
  const firstMatch = groups.find((group) => group.visible.length)?.visible[0];

  function selectTemplate(templateId: string) {
    if (templateId === selectedTemplate?.id) {
      setNavOpen(false);
      return;
    }
    void navigate({ to: "/settings/new-project/modules/$templateId", params: { templateId } });
  }

  useEffect(() => {
    setNavOpen(false);
    setFilter("");
  }, [selectedTemplate?.id]);

  useEffect(() => {
    if (search) return;
    navigation.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [selectedTemplate?.id, search, navOpen]);

  useEffect(() => {
    if (templates.data && selectedTemplate && selectedTemplateId !== selectedTemplate.id) {
      void navigate({
        to: "/settings/new-project/modules/$templateId",
        params: { templateId: selectedTemplate.id },
        replace: true,
      });
    }
  }, [navigate, selectedTemplate, selectedTemplateId, templates.data]);

  const createTemplate = useMutation({
    mutationFn: (payload: { name: string; kind: ModuleKind }) =>
      apiRequest<ModuleTemplate>("/api/module-templates", {
        method: "POST",
        body: { key: slugifyKey(payload.name) || `module-${Date.now()}`, name: payload.name, kind: payload.kind },
      }),
    onMutate() {
      setCreateError(null);
    },
    async onSuccess(template) {
      setCreateError(null);
      setCreateOpen(false);
      await queryClient.invalidateQueries({ queryKey: queryKeys.moduleTemplates });
      await navigate({ to: "/settings/new-project/modules/$templateId", params: { templateId: template.id } });
    },
    onError(error) {
      setCreateError(error instanceof ApiClientError ? error.message : m.module_create_template_error());
    },
  });
  const updateTemplate = useMutation({
    mutationFn: ({ templateId, payload }: { templateId: string; payload: TemplateUpdatePayload }) =>
      apiRequest<ModuleTemplate>(`/api/module-templates/${templateId}`, { method: "PATCH", body: payload }),
    onMutate() {
      setUpdateError(null);
    },
    async onSuccess() {
      toast.success(m.template_saved());
      setUpdateError(null);
      await queryClient.invalidateQueries({ queryKey: queryKeys.moduleTemplates });
    },
    onError(error) {
      setUpdateError(error instanceof ApiClientError ? error.message : m.template_update_error());
    },
  });
  const saveField = useMutation({
    mutationFn: ({ templateId, payload }: { templateId: string; payload: FieldPayload }) =>
      apiRequest(`/api/module-templates/${templateId}/fields`, { method: "POST", body: payload }),
    onMutate() {
      setFieldError(null);
    },
    async onSuccess() {
      setFieldError(null);
      await queryClient.invalidateQueries({ queryKey: queryKeys.moduleTemplates });
    },
    onError(error) {
      setFieldError(error instanceof ApiClientError ? error.message : m.field_save_error());
    },
  });
  const deleteField = useMutation({
    mutationFn: ({ templateId, fieldId }: { templateId: string; fieldId: string }) =>
      apiRequest(`/api/module-templates/${templateId}/fields/${fieldId}`, { method: "DELETE" }),
    onMutate() {
      setFieldError(null);
    },
    async onSuccess() {
      await queryClient.invalidateQueries({ queryKey: queryKeys.moduleTemplates });
    },
    onError(error) {
      setFieldError(error instanceof ApiClientError ? error.message : m.field_delete_error());
    },
  });
  const deleteTemplate = useMutation({
    mutationFn: (templateId: string) => apiRequest(`/api/module-templates/${templateId}`, { method: "DELETE" }),
    async onSuccess() {
      await queryClient.invalidateQueries({ queryKey: queryKeys.moduleTemplates });
      await navigate({ to: "/settings/new-project", replace: true });
    },
    onError(error) {
      setUpdateError(error instanceof ApiClientError ? error.message : m.template_update_error());
    },
  });
  const reorderTemplates = useMutation({
    mutationFn: (ids: string[]) => apiRequest("/api/module-templates/reorder", { method: "POST", body: { ids } }),
    async onSuccess() {
      await queryClient.invalidateQueries({ queryKey: queryKeys.moduleTemplates });
    },
    onError(error) {
      setUpdateError(error instanceof ApiClientError ? error.message : m.template_update_error());
    },
  });
  const reorderFields = useMutation({
    mutationFn: ({ templateId, ids }: { templateId: string; ids: string[] }) =>
      apiRequest(`/api/module-templates/${templateId}/fields/reorder`, { method: "POST", body: { ids } }),
    async onSuccess() {
      await queryClient.invalidateQueries({ queryKey: queryKeys.moduleTemplates });
    },
    onError(error) {
      setFieldError(error instanceof ApiClientError ? error.message : m.field_save_error());
    },
  });
  const resetTemplate = useMutation({
    mutationFn: (templateId: string) =>
      apiRequest(`/api/module-templates/${templateId}/reset`, { method: "POST" }),
    onMutate() {
      setUpdateError(null);
    },
    async onSuccess() {
      toast.success(m.template_restored());
      setUpdateError(null);
      await queryClient.invalidateQueries({ queryKey: queryKeys.moduleTemplates });
    },
    onError(error) {
      setUpdateError(error instanceof ApiClientError ? error.message : m.template_update_error());
    },
  });

  useEffect(() => {
    setUpdateError(null);
    setFieldError(null);
    updateTemplate.reset();
    saveField.reset();
    deleteField.reset();
  }, [selectedTemplate?.id]);

  function moveTemplate(draggedId: string, targetId: string) {
    const ids = orderedItems.map((item) => item.id);
    const from = ids.indexOf(draggedId);
    const to = ids.indexOf(targetId);
    ids.splice(to, 0, ids.splice(from, 1)[0]!);
    reorderTemplates.mutate(ids);
  }

  function moveTemplateByOffset(templateId: string, sectionItems: ModuleTemplate[], offset: -1 | 1) {
    const index = sectionItems.findIndex((item) => item.id === templateId);
    const target = sectionItems[index + offset];
    if (target) moveTemplate(templateId, target.id);
  }

  return (
    <main className="template-shell grid content-start grid-cols-1 md:grid-cols-[16rem_minmax(0,1fr)] md:grid-rows-[auto_1fr]">
      <NotionToolbar className="col-span-full justify-between p-0 pr-3 sm:pr-5">
        <div className="flex h-12 items-center px-3 md:w-64 md:bg-muted/80 dark:md:bg-sidebar">
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            onClick={() => void navigate({ to: "/" })}
          >
            <ArrowLeft />
            {m.common_back_home()}
          </Button>
        </div>
        <AccountMenu />
      </NotionToolbar>

      <aside className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 bg-muted/80 px-3 py-2 md:sticky md:top-12 md:flex md:h-[calc(100dvh-3rem)] md:flex-col md:items-stretch md:gap-4 dark:bg-sidebar">
        <Button
          variant="ghost"
          aria-expanded={navOpen}
          aria-controls="template-navigation"
          className="min-w-0 justify-start md:hidden"
          onClick={() => setNavOpen(!navOpen)}
        >
          {SelectedIcon && <SelectedIcon />}
          <span className="truncate">{selectedTemplate?.name ?? m.module_templates_title()}</span>
          <ChevronDown className={navOpen ? "rotate-180" : ""} />
        </Button>
        <div
          id="template-navigation"
          className={`order-last col-span-full min-h-0 flex-col gap-3 md:order-none md:flex md:gap-4 ${navOpen ? "flex" : "hidden"}`}
        >
          <div className="flex h-8 min-w-0 shrink-0 items-center gap-2 rounded-md bg-foreground/5 px-2 text-muted-foreground focus-within:bg-background focus-within:ring-2 focus-within:ring-ring">
            <Search aria-hidden className="size-4 shrink-0" />
            <Input
              ref={searchInput}
              value={filter}
              aria-label={m.template_search()}
              placeholder={m.template_search()}
              className="h-7 border-0 bg-transparent p-0 text-foreground hover:bg-transparent focus-visible:ring-0"
              onChange={(event) => setFilter(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Escape") setFilter("");
                if (event.key === "Enter" && firstMatch) selectTemplate(firstMatch.id);
              }}
            />
            {filter && (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={m.template_search_clear()}
                onClick={() => {
                  setFilter("");
                  searchInput.current?.focus();
                }}
              >
                <X />
              </Button>
            )}
          </div>
          <nav
            ref={navigation}
            aria-label={m.module_templates_title()}
            className="grid min-h-0 grid-cols-1 content-start gap-5 overflow-y-auto overscroll-contain max-md:max-h-40"
          >
            {groups.map(({ title, all, visible }) => (
              <TemplateListSection
                key={title}
                title={title}
                filtering={!!search}
                items={visible}
                selectedId={selectedTemplate?.id}
                onDropTemplate={moveTemplate}
                onMoveTemplate={(templateId, offset) => moveTemplateByOffset(templateId, all, offset)}
                onSelect={selectTemplate}
              />
            ))}
            {search && !firstMatch && !templates.isPending && (
              <NotionEmpty role="status">{m.template_search_empty()}</NotionEmpty>
            )}
          </nav>
        </div>
        <Button
          variant="ghost"
          className="h-9 justify-start gap-2.5 font-medium text-muted-foreground max-md:px-2 max-md:text-xs"
          onClick={() => {
            setCreateError(null);
            setCreateOpen(true);
          }}
        >
          <Plus />
          {m.module_new()}
        </Button>
      </aside>

      <section className="mx-auto w-full min-w-0 max-w-3xl px-4 pt-5 pb-24 sm:px-9 md:pt-8 lg:px-12">
        <header className="mb-6 flex items-center gap-1.5 md:mb-9">
          <h1 className="text-xl leading-tight font-semibold tracking-tight sm:text-2xl">
            {m.module_templates_title()}
          </h1>
          <Popover>
            <PopoverTrigger asChild>
              <Button
                size="icon-sm"
                variant="ghost"
                className="text-muted-foreground"
                aria-label={m.template_scope_label()}
              >
                <Info />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-64 p-3 text-sm leading-relaxed" aria-label={m.template_scope_label()}>
              {m.module_templates_description()}
            </PopoverContent>
          </Popover>
        </header>
        {templates.isPending ? (
          <NotionEmpty>{m.module_templates_loading()}</NotionEmpty>
        ) : templates.isError ? (
          <Button variant="outline" onClick={() => void templates.refetch()}>
            {m.common_retry()}
          </Button>
        ) : (
          <ModuleTemplateEditor
            key={selectedTemplate?.id}
            template={selectedTemplate}
            members={members.data?.items ?? []}
            isUpdating={updateTemplate.isPending || resetTemplate.isPending || deleteTemplate.isPending}
            updateError={updateError}
            isSavingField={saveField.isPending || deleteField.isPending || reorderFields.isPending}
            fieldError={fieldError}
            onUpdate={(templateId, payload) => updateTemplate.mutate({ templateId, payload })}
            onSaveField={async (templateId, payload) => {
              await saveField.mutateAsync({ templateId, payload });
            }}
            onDeleteField={(templateId, fieldId) => deleteField.mutate({ templateId, fieldId })}
            onDeleteTemplate={(templateId) => deleteTemplate.mutate(templateId)}
            onResetTemplate={(templateId) => resetTemplate.mutate(templateId)}
            onReorderFields={(templateId, ids) => reorderFields.mutate({ templateId, ids })}
            onBeginUpdate={() => {
              setUpdateError(null);
              updateTemplate.reset();
            }}
            onBeginFieldEdit={() => {
              setFieldError(null);
              saveField.reset();
              deleteField.reset();
            }}
          />
        )}
      </section>
      <CreateModuleDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        error={createError}
        isPending={createTemplate.isPending}
        onCreate={(name, kind) => createTemplate.mutate({ name, kind })}
      />
    </main>
  );
}

function CreateModuleDialog({
  open,
  onOpenChange,
  error,
  isPending,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  error: string | null;
  isPending: boolean;
  onCreate: (name: string, kind: ModuleKind) => void;
}) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<ModuleKind>("timeline");
  useEffect(() => {
    if (!open) {
      setName("");
      setKind("timeline");
    }
  }, [open]);
  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && isPending) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="sm:max-w-sm" showCloseButton={!isPending}>
        <DialogHeader className="pr-8 text-left">
          <DialogTitle>{m.module_new()}</DialogTitle>
          <DialogDescription>{m.module_settings_scope()}</DialogDescription>
        </DialogHeader>
        <form
          className="grid min-w-0 gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!isPending && name.trim()) onCreate(name.trim(), kind);
          }}
        >
          <label className="grid gap-2 text-sm">
            {m.template_name_label()}
            <Input
              value={name}
              disabled={isPending}
              maxLength={120}
              autoFocus
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <ModuleKindPicker value={kind} onChange={setKind} disabled={isPending} />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={isPending} onClick={() => onOpenChange(false)}>
              {m.common_cancel()}
            </Button>
            <Button type="submit" disabled={!name.trim() || isPending}>
              {m.module_new()}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
