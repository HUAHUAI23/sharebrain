// 默认模块和项目模块共用同一个字段编辑器。
import { m } from "@sharebrain/i18n";
import { Button } from "@sharebrain/ui/components/button";
import { Input } from "@sharebrain/ui/components/input";
import { NotionSegmentedButton, NotionSegmentedControl } from "@sharebrain/ui/components/notion";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@sharebrain/ui/components/sheet";
import { Switch } from "@sharebrain/ui/components/switch";
import { useIsMobile } from "@sharebrain/ui/hooks/use-mobile";
import { useForm } from "@tanstack/react-form";
import { Plus, X } from "lucide-react";
import { useEffect, useRef } from "react";

import { DynamicFieldControl, formatModuleFieldValue } from "../dynamic-fields/dynamic-field-control";
import { FieldTypeIcon } from "./field-type-icon";
import { getFieldTypeLabel, moduleFieldTypes, slugifyKey } from "./module-template-utils";

import type {
  FieldDefaultKind,
  ModuleFieldOption,
  ModuleFieldType,
  ModuleTemplateField,
  TenantMember,
} from "@sharebrain/contracts";
import type { FieldPayload } from "./module-template-editor.types";

type FieldEditorSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  field: ModuleTemplateField | undefined;
  members: TenantMember[];
  isSaving: boolean;
  error: string | null;
  onEdit: () => void;
  onSave: (payload: FieldPayload) => Promise<void>;
};

function newOption(): ModuleFieldOption {
  return { id: `option-${crypto.randomUUID()}`, label: "", color: "gray" };
}

function FieldOptions({
  options,
  onChange,
}: {
  options: ModuleFieldOption[];
  onChange: (options: ModuleFieldOption[]) => void;
}) {
  const focusId = useRef<string | null>(null);

  function addOption() {
    const option = newOption();
    focusId.current = option.id;
    onChange([...options, option]);
  }

  return (
    <fieldset className="grid min-w-0 grid-cols-1 gap-1.5">
      <legend className="mb-2 text-sm">{m.field_options_label()}</legend>
      {options.map((option, index) => (
        <div className="flex items-center gap-1" key={option.id}>
          <Input
            ref={(node) => {
              if (node && focusId.current === option.id) {
                focusId.current = null;
                node.focus();
              }
            }}
            aria-label={m.field_option_number({ index: index + 1 })}
            placeholder={m.field_option_number({ index: index + 1 })}
            value={option.label}
            onChange={(event) =>
              onChange(
                options.map((entry) => (entry.id === option.id ? { ...entry, label: event.target.value } : entry)),
              )
            }
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (option.label.trim()) addOption();
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="text-muted-foreground"
            aria-label={m.common_delete_named({ name: option.label || String(index + 1) })}
            onClick={() => onChange(options.filter((entry) => entry.id !== option.id))}
          >
            <X />
          </Button>
        </div>
      ))}
      <Button type="button" variant="ghost" size="sm" className="w-fit text-muted-foreground" onClick={addOption}>
        <Plus />
        {m.field_option_add()}
      </Button>
    </fieldset>
  );
}

export function FieldEditorSheet({
  open,
  onOpenChange,
  field,
  members,
  isSaving,
  error,
  onEdit,
  onSave,
}: FieldEditorSheetProps) {
  const isMobile = useIsMobile();
  const nameInput = useRef<HTMLInputElement>(null);
  const form = useForm({
    defaultValues: toFieldDraft(field),
    onSubmit: async ({ value }) => {
      if (isSaving || !canSaveField(value)) return;
      try {
        await onSave({
          ...(field ? { id: field.id } : {}),
          key: field?.key ?? (slugifyKey(value.label) || `field-${Date.now()}`),
          label: value.label.trim(),
          type: value.type,
          required: value.required,
          defaultKind: value.defaultKind,
          defaultValue: value.defaultKind === "literal" ? value.defaultValue : undefined,
          options: value.type === "select" ? value.options.filter((option) => option.label.trim()) : [],
        });
        onOpenChange(false);
      } catch {
        // 保存错误由调用方传回，保留当前输入以便重试。
      }
    },
  });

  useEffect(() => {
    if (open) form.reset(toFieldDraft(field));
  }, [field?.id, form, open]);

  function changeType(type: ModuleFieldType) {
    onEdit();
    form.setFieldValue("type", type);
    form.setFieldValue("defaultKind", "none");
    form.setFieldValue("defaultValue", null);
    if (type === "select" && !form.state.values.options.length) {
      form.setFieldValue("options", [newOption()]);
    }
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!isSaving) onOpenChange(next);
      }}
    >
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        aria-describedby={undefined}
        showCloseButton={false}
        className={
          isMobile
            ? "max-h-[94dvh] rounded-t-md"
            : "inset-y-auto top-[10dvh] right-6 h-auto max-h-[84dvh] w-full rounded-md border shadow-lg sm:max-w-md"
        }
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          nameInput.current?.focus();
        }}
      >
        <SheetHeader className="shrink-0 flex-row items-center justify-between px-4 pt-4 pb-2 sm:px-5">
          <SheetTitle className="text-base font-semibold">
            {field ? m.field_edit_title() : m.field_create_title()}
          </SheetTitle>
          <SheetClose asChild>
            <Button
              type="button"
              disabled={isSaving}
              variant="ghost"
              size="icon-sm"
              aria-label={m.common_close()}
              className="text-muted-foreground"
            >
              <X />
            </Button>
          </SheetClose>
        </SheetHeader>
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
        >
          <div className="min-h-0 overflow-y-auto px-4 pt-2 pb-4 sm:px-5">
            <fieldset disabled={isSaving} className="grid min-w-0 grid-cols-1 gap-4">
              <form.Field name="label">
                {(input) => (
                  <label className="grid gap-2 text-sm">
                    {m.field_label_label()}
                    <Input
                      ref={nameInput}
                      maxLength={120}
                      placeholder={m.field_label_example()}
                      className="h-9 border-border bg-background"
                      value={input.state.value}
                      onChange={(event) => {
                        onEdit();
                        input.handleChange(event.target.value);
                      }}
                    />
                  </label>
                )}
              </form.Field>
              <form.Subscribe selector={(state) => state.values.type}>
                {(type) => (
                  <fieldset className="grid min-w-0 grid-cols-4 gap-1.5">
                    <legend className="mb-2 text-sm">{m.field_type_label()}</legend>
                    {moduleFieldTypes.map((choice) => (
                      <label key={choice} className="min-w-0 cursor-pointer">
                        <input
                          type="radio"
                          name="field-type"
                          className="peer sr-only"
                          checked={choice === type}
                          value={choice}
                          onChange={() => changeType(choice)}
                        />
                        <span className="flex min-h-14 flex-col items-center justify-center gap-1 rounded-md border border-border-subtle px-0.5 py-1 text-center text-xs text-muted-foreground hover:bg-muted peer-checked:border-foreground/50 peer-checked:bg-muted peer-checked:font-medium peer-checked:text-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
                          <FieldTypeIcon type={choice} />
                          {getFieldTypeLabel(choice)}
                        </span>
                      </label>
                    ))}
                  </fieldset>
                )}
              </form.Subscribe>
              <form.Subscribe selector={(state) => state.values}>
                {({ type, options, defaultKind, defaultValue }) => (
                  <>
                    {type === "select" && (
                      <FieldOptions
                        options={options}
                        onChange={(next) => {
                          onEdit();
                          form.setFieldValue("options", next);
                          if (
                            defaultValue &&
                            !next.some((entry) => entry.id === defaultValue && entry.label.trim())
                          ) {
                            form.setFieldValue("defaultValue", null);
                          }
                        }}
                      />
                    )}
                    <div className="grid min-w-0 grid-cols-1 gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm">{m.field_default_kind_label()}</span>
                        <NotionSegmentedControl role="group" aria-label={m.field_default_kind_label()}>
                          {getDefaultKinds(type).map((kind) => (
                            <NotionSegmentedButton
                              key={kind}
                              active={kind === defaultKind}
                              className="min-h-8 whitespace-normal px-2"
                              onClick={() => {
                                if (defaultKind === kind) return;
                                onEdit();
                                form.setFieldValue("defaultKind", kind);
                                form.setFieldValue(
                                  "defaultValue",
                                  kind === "literal" && type === "boolean" ? false : null,
                                );
                              }}
                            >
                              {getDefaultKindLabel(kind)}
                            </NotionSegmentedButton>
                          ))}
                        </NotionSegmentedControl>
                      </div>
                      {defaultKind === "literal" && (
                        <DynamicFieldControl
                          type={type}
                          members={members}
                          options={options.filter((option) => option.label.trim())}
                          value={defaultValue}
                          disabled={isSaving}
                          ariaLabel={m.field_default_value_label()}
                          onValueChange={(value) => {
                            onEdit();
                            form.setFieldValue("defaultValue", value);
                          }}
                        />
                      )}
                    </div>
                  </>
                )}
              </form.Subscribe>
              <form.Field name="required">
                {(input) => (
                  <label className="flex min-h-8 items-center justify-between gap-2 text-sm">
                    {m.field_required()}
                    <Switch
                      checked={input.state.value}
                      onCheckedChange={(checked) => {
                        onEdit();
                        input.handleChange(checked);
                      }}
                    />
                  </label>
                )}
              </form.Field>
            </fieldset>
          </div>
          <SheetFooter className="shrink-0 gap-2 border-t border-border-subtle px-4 py-3 sm:px-5">
            {error && (
              <p role="alert" className="break-words text-sm text-destructive">
                {error}
              </p>
            )}
            <form.Subscribe selector={(state) => state.values}>
              {(values) => {
                const valid = canSaveField(values);
                return (
                  <div className="flex items-center justify-end gap-2">
                    {!valid && values.label.trim() && !error && (
                      <span role="status" className="mr-auto text-xs text-muted-foreground">
                        {values.type === "select" && !values.options.some((option) => option.label.trim())
                          ? m.field_add_option_hint()
                          : m.field_default_missing()}
                      </span>
                    )}
                    <Button type="button" variant="ghost" disabled={isSaving} onClick={() => onOpenChange(false)}>
                      {m.common_cancel()}
                    </Button>
                    <Button type="submit" disabled={isSaving || !valid}>
                      {m.common_save()}
                    </Button>
                  </div>
                );
              }}
            </form.Subscribe>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

type FieldDraft = {
  label: string;
  type: ModuleFieldType;
  required: boolean;
  defaultKind: FieldDefaultKind;
  defaultValue: unknown;
  options: ModuleFieldOption[];
};

function toFieldDraft(field?: ModuleTemplateField): FieldDraft {
  return {
    label: field?.label ?? "",
    type: field?.type ?? "text",
    required: field?.required ?? false,
    defaultKind: field?.defaultKind ?? "none",
    defaultValue: field?.defaultValue ?? null,
    options: field?.options.map((option) => ({ ...option })) ?? [],
  };
}

function getDefaultKinds(type: ModuleFieldType): FieldDefaultKind[] {
  if (type === "datetime") return ["none", "literal", "now"];
  if (type === "date") return ["none", "literal", "today"];
  if (type === "user") return ["none", "literal", "current_user"];
  return ["none", "literal"];
}

function getDefaultKindLabel(kind: FieldDefaultKind) {
  const labels = {
    none: m.field_default_none(),
    literal: m.field_default_literal(),
    now: m.field_default_now(),
    today: m.field_default_today(),
    current_user: m.field_default_current_user(),
  };
  return labels[kind];
}

export function getDefaultSummary(field: ModuleTemplateField, members: TenantMember[]) {
  if (field.defaultKind === "none") return "";
  if (field.defaultKind !== "literal") return getDefaultKindLabel(field.defaultKind);
  return formatModuleFieldValue(field, field.defaultValue, members);
}

function canSaveField(value: FieldDraft) {
  if (!value.label.trim()) return false;
  if (value.type === "select" && !value.options.some((option) => option.label.trim())) return false;
  if (value.defaultKind !== "literal") return true;
  if (value.type === "boolean") return typeof value.defaultValue === "boolean";
  if (value.type === "number")
    return typeof value.defaultValue === "number" && Number.isFinite(value.defaultValue);
  if (value.type === "select") {
    return value.options.some((option) => option.id === value.defaultValue && option.label.trim().length > 0);
  }
  return typeof value.defaultValue === "string" && value.defaultValue.trim().length > 0;
}
