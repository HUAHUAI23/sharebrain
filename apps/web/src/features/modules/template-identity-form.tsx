// 编辑初始模块身份和启用状态，所有字段使用同一次显式保存。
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
} from "@sharebrain/ui/components/alert-dialog";
import { Button } from "@sharebrain/ui/components/button";
import { Input } from "@sharebrain/ui/components/input";
import { Switch } from "@sharebrain/ui/components/switch";
import { Textarea } from "@sharebrain/ui/components/textarea";
import { useForm, useStore } from "@tanstack/react-form";
import { useBlocker } from "@tanstack/react-router";
import { Check, Pencil } from "lucide-react";
import { type ReactNode, useEffect } from "react";

import type { ModuleTemplate } from "@sharebrain/contracts";
import type { TemplateUpdatePayload } from "./module-template-editor.types";

type TemplateIdentityFormProps = {
  children: ReactNode;
  template: ModuleTemplate;
  isUpdating: boolean;
  error: string | null;
  onEdit: () => void;
  onUpdate: (templateId: string, payload: TemplateUpdatePayload) => void;
};

export function TemplateIdentityForm({
  template,
  children,
  isUpdating,
  error,
  onEdit,
  onUpdate,
}: TemplateIdentityFormProps) {
  function changed(values: ReturnType<typeof toIdentityDraft>) {
    return (
      values.name.trim() !== template.name ||
      values.description.trim() !== (template.description ?? "") ||
      values.includedInNewProjects !== template.includedInNewProjects
    );
  }

  const form = useForm({
    defaultValues: toIdentityDraft(template),
    onSubmit: ({ value }) => {
      if (isUpdating || !value.name.trim() || !changed(value)) return;
      onUpdate(template.id, {
        name: value.name.trim(),
        description: value.description.trim(),
        includedInNewProjects: value.includedInNewProjects,
      });
    },
  });

  useEffect(() => {
    form.reset(toIdentityDraft(template));
  }, [form, template.description, template.includedInNewProjects, template.name]);

  const dirty = useStore(form.store, (state) => changed(state.values));
  const canSave = useStore(form.store, (state) => state.canSubmit && !!state.values.name.trim());
  const blocker = useBlocker({
    disabled: !dirty || isUpdating,
    shouldBlockFn: ({ current, next }) => current.pathname !== next.pathname,
    withResolver: true,
  });

  function cancelChanges() {
    onEdit();
    form.reset(toIdentityDraft(template));
  }

  return (
    <form
      className="grid min-w-0 grid-cols-1 gap-1"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || isUpdating) return;
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          void form.handleSubmit();
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <header className="mb-1 flex min-h-10 items-center justify-between gap-2 border-b border-border pb-2">
        <h2 className="text-base font-semibold">{m.project_settings_general()}</h2>
        <div className="flex items-center gap-1">
          {dirty ? (
            <>
              <Button type="button" size="sm" variant="ghost" disabled={isUpdating} onClick={cancelChanges}>
                {m.common_cancel()}
              </Button>
              <Button size="sm" type="submit" disabled={!canSave || isUpdating}>
                <Check />
                {m.common_save()}
              </Button>
            </>
          ) : (
            children
          )}
        </div>
      </header>
      <form.Field
        name="name"
        validators={{ onChange: ({ value }) => (!value.trim() ? m.template_name_missing() : undefined) }}
      >
        {(field) => (
          <IdentityRow label={m.template_name_label()}>
            <Input
              id={field.name}
              disabled={isUpdating}
              aria-invalid={!field.state.meta.isValid}
              maxLength={120}
              className="h-6 rounded-none border-0 bg-transparent p-0 text-muted-foreground hover:bg-transparent focus-visible:bg-transparent focus-visible:text-foreground focus-visible:ring-0"
              value={field.state.value}
              onBlur={field.handleBlur}
              onChange={(event) => {
                onEdit();
                field.handleChange(event.target.value);
              }}
            />
            {!field.state.meta.isValid ? (
              <p className="text-xs text-destructive">{String(field.state.meta.errors[0] ?? "")}</p>
            ) : null}
          </IdentityRow>
        )}
      </form.Field>
      <form.Field name="description">
        {(field) => (
          <IdentityRow label={m.template_description_label()}>
            <Textarea
              id={field.name}
              disabled={isUpdating}
              maxLength={500}
              placeholder={m.template_description_empty()}
              rows={1}
              className="min-h-6 resize-none rounded-none border-0 bg-transparent p-0 text-sm leading-6 text-muted-foreground shadow-none focus-visible:text-foreground focus-visible:ring-0 dark:bg-transparent"
              value={field.state.value}
              onChange={(event) => {
                onEdit();
                field.handleChange(event.target.value);
              }}
            />
          </IdentityRow>
        )}
      </form.Field>
      {!template.isSystemFixed && (
        <form.Field name="includedInNewProjects">
          {(field) => (
            <label className="flex min-h-12 cursor-pointer items-center justify-between gap-2 text-sm font-semibold">
              {m.module_included()}
              <Switch
                checked={field.state.value}
                disabled={isUpdating}
                onCheckedChange={(checked) => {
                  onEdit();
                  field.handleChange(checked);
                }}
              />
            </label>
          )}
        </form.Field>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {blocker.status === "blocked" && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open) blocker.reset();
          }}
        >
          <AlertDialogContent size="sm">
            <AlertDialogHeader>
              <AlertDialogTitle>{m.template_discard_title()}</AlertDialogTitle>
              <AlertDialogDescription>{m.template_discard_detail({ name: template.name })}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{m.template_keep_editing()}</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={blocker.proceed}>
                {m.template_discard()}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </form>
  );
}

function IdentityRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="group relative -mx-2 grid min-w-0 cursor-text grid-cols-1 gap-0.5 rounded-md border border-transparent px-2 py-2.5 pr-10 text-sm hover:bg-muted focus-within:border-ring/50 focus-within:bg-background focus-within:ring-2 focus-within:ring-(--ring-soft)">
      <span className="font-semibold text-foreground">{label}</span>
      {children}
      <Pencil
        aria-hidden
        className="absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-muted-foreground opacity-80 group-hover:opacity-100 group-focus-within:hidden"
      />
    </label>
  );
}

function toIdentityDraft(template: ModuleTemplate) {
  return {
    name: template.name,
    description: template.description ?? "",
    includedInNewProjects: template.includedInNewProjects,
  };
}
