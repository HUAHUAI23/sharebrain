// 编辑单个初始模块的身份信息、启用状态与时间线字段。
import { m } from "@sharebrain/i18n";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@sharebrain/ui/components/alert-dialog";
import { Button } from "@sharebrain/ui/components/button";
import { NotionEmpty, NotionList, NotionListRow, NotionText } from "@sharebrain/ui/components/notion";
import { Tooltip, TooltipContent, TooltipTrigger } from "@sharebrain/ui/components/tooltip";
import { ChevronDown, ChevronUp, GripVertical, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";

import { FieldEditorSheet, getDefaultSummary } from "./field-editor-sheet";
import { FieldTypeIcon } from "./field-type-icon";
import { getFieldTypeLabel } from "./module-template-utils";
import { TemplateIdentityForm } from "./template-identity-form";

import type { ModuleTemplate, ModuleTemplateField, TenantMember } from "@sharebrain/contracts";
import type { FieldPayload, TemplateUpdatePayload } from "./module-template-editor.types";

type ModuleTemplateEditorProps = {
  template: ModuleTemplate | undefined;
  members: TenantMember[];
  isUpdating: boolean;
  updateError: string | null;
  isSavingField: boolean;
  fieldError: string | null;
  onUpdate: (templateId: string, payload: TemplateUpdatePayload) => void;
  onSaveField: (templateId: string, payload: FieldPayload) => Promise<void>;
  onDeleteField: (templateId: string, fieldId: string) => void;
  onDeleteTemplate: (templateId: string) => void;
  onResetTemplate: (templateId: string) => void;
  onReorderFields: (templateId: string, ids: string[]) => void;
  onBeginUpdate: () => void;
  onBeginFieldEdit: () => void;
};

export function ModuleTemplateEditor({
  template,
  members,
  isUpdating,
  updateError,
  isSavingField,
  fieldError,
  onUpdate,
  onSaveField,
  onDeleteField,
  onDeleteTemplate,
  onResetTemplate,
  onReorderFields,
  onBeginUpdate,
  onBeginFieldEdit,
}: ModuleTemplateEditorProps) {
  const [fieldSheetOpen, setFieldSheetOpen] = useState(false);
  const [editingField, setEditingField] = useState<ModuleTemplateField>();
  const [draggedFieldId, setDraggedFieldId] = useState<string>();

  if (!template) return <NotionEmpty className="p-12">{m.template_select_empty()}</NotionEmpty>;

  return (
    <section className="min-w-0">
      <TemplateIdentityForm
        template={template}
        isUpdating={isUpdating}
        error={updateError}
        onEdit={onBeginUpdate}
        onUpdate={onUpdate}
      >
        {template.isSystemFixed ? (
          <AlertDialog>
            <Tooltip>
              <TooltipTrigger asChild>
                <AlertDialogTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={isUpdating}
                    className="text-muted-foreground"
                    aria-label={m.template_restore()}
                  >
                    <RotateCcw />
                  </Button>
                </AlertDialogTrigger>
              </TooltipTrigger>
              <TooltipContent>{m.template_restore()}</TooltipContent>
            </Tooltip>
            <AlertDialogContent size="sm">
              <AlertDialogHeader>
                <AlertDialogTitle>{m.template_restore_title()}</AlertDialogTitle>
                <AlertDialogDescription>{m.template_restore_description()}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{m.common_cancel()}</AlertDialogCancel>
                <AlertDialogAction onClick={() => onResetTemplate(template.id)}>
                  {m.template_restore()}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ) : (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                type="button"
                className="text-muted-foreground hover:text-destructive"
                variant="ghost"
                size="icon-sm"
                disabled={isUpdating}
                aria-label={m.common_delete_named({ name: template.name })}
              >
                <Trash2 />
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent size="sm">
              <AlertDialogHeader>
                <AlertDialogTitle>{m.template_delete_title()}</AlertDialogTitle>
                <AlertDialogDescription>{m.template_delete_description()}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{m.common_cancel()}</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={() => onDeleteTemplate(template.id)}>
                  {m.common_delete_named({ name: template.name })}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </TemplateIdentityForm>
      {template.kind === "timeline" ? (
        <section className="mt-6 grid min-w-0 grid-cols-1 gap-2 sm:mt-9">
          <h3 className="flex items-center gap-2 border-b border-border pb-3 text-base font-semibold">
            {m.template_fields_title()}
            {template.fields.length > 0 && (
              <span className="text-sm font-normal text-muted-foreground">{template.fields.length}</span>
            )}
          </h3>
          {template.fields.length ? (
            <NotionList className="min-w-0 grid-cols-1 gap-0 divide-y divide-border-subtle">
              {template.fields.map((field, index) => {
                const defaultSummary = getDefaultSummary(field, members);
                return (
                  <NotionListRow
                    key={field.id}
                    className="group min-h-12 grid-cols-[14px_minmax(0,1fr)_auto] gap-1 px-1 py-1 hover:bg-muted sm:gap-2"
                    draggable
                    onDragStart={() => setDraggedFieldId(field.id)}
                    onDragEnd={() => setDraggedFieldId(undefined)}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={() => {
                      if (!draggedFieldId || draggedFieldId === field.id) return;
                      const ids = template.fields.map((item) => item.id);
                      const from = ids.indexOf(draggedFieldId);
                      const to = ids.indexOf(field.id);
                      ids.splice(to, 0, ids.splice(from, 1)[0]!);
                      onReorderFields(template.id, ids);
                      setDraggedFieldId(undefined);
                    }}
                  >
                    <GripVertical className="size-3.5 cursor-grab text-muted-foreground/30 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 max-md:opacity-100 pointer-coarse:opacity-100" />
                    <button
                      type="button"
                      className="flex min-w-0 items-center gap-2 text-left"
                      onClick={() => {
                        onBeginFieldEdit();
                        setEditingField(field);
                        setFieldSheetOpen(true);
                      }}
                    >
                      <FieldTypeIcon type={field.type} />
                      <NotionText
                        title={field.label}
                        titleClassName="text-sm font-medium"
                        description={[
                          getFieldTypeLabel(field.type),
                          field.required && m.field_required(),
                          defaultSummary,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      />
                    </button>
                    <div className="flex items-center justify-end opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 max-md:opacity-100 pointer-coarse:opacity-100">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={m.common_move_up()}
                        disabled={isSavingField || index === 0}
                        onClick={() => {
                          const ids = template.fields.map((item) => item.id);
                          [ids[index - 1], ids[index]] = [ids[index]!, ids[index - 1]!];
                          onReorderFields(template.id, ids);
                        }}
                      >
                        <ChevronUp />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={m.common_move_down()}
                        disabled={isSavingField || index === template.fields.length - 1}
                        onClick={() => {
                          const ids = template.fields.map((item) => item.id);
                          [ids[index], ids[index + 1]] = [ids[index + 1]!, ids[index]!];
                          onReorderFields(template.id, ids);
                        }}
                      >
                        <ChevronDown />
                      </Button>
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={m.common_delete_named({ name: field.label })}
                            disabled={isSavingField}
                          >
                            <Trash2 />
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent size="sm">
                          <AlertDialogHeader>
                            <AlertDialogTitle>{m.field_delete_title()}</AlertDialogTitle>
                            <AlertDialogDescription>
                              {m.field_delete_description({ name: field.label })}
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>{m.common_cancel()}</AlertDialogCancel>
                            <AlertDialogAction
                              variant="destructive"
                              onClick={() => onDeleteField(template.id, field.id)}
                            >
                              {m.common_delete_named({ name: field.label })}
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  </NotionListRow>
                );
              })}
            </NotionList>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            className="-mx-2 h-10 justify-start gap-2 text-sm font-medium text-muted-foreground"
            disabled={isSavingField}
            onClick={() => {
              onBeginFieldEdit();
              setEditingField(undefined);
              setFieldSheetOpen(true);
            }}
          >
            <Plus />
            {m.field_create_title()}
          </Button>
          {fieldError && !fieldSheetOpen && (
            <p role="alert" className="text-sm text-destructive">
              {fieldError}
            </p>
          )}
        </section>
      ) : null}

      <FieldEditorSheet
        open={fieldSheetOpen}
        onOpenChange={setFieldSheetOpen}
        field={editingField}
        members={members}
        isSaving={isSavingField}
        error={fieldError}
        onEdit={onBeginFieldEdit}
        onSave={(payload) => onSaveField(template.id, payload)}
      />
    </section>
  );
}
