// 展示时间线记录、属性摘要与记录创建入口。
import { m } from "@sharebrain/i18n";
import { Button } from "@sharebrain/ui/components/button";
import { NotionEmpty } from "@sharebrain/ui/components/notion";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Pencil, Plus, X } from "lucide-react";
import { useState } from "react";

import { PageTitle } from "../../components/page-title";
import { apiRequest, queryKeys } from "../../lib/api-client";
import { formatModuleFieldValue } from "../dynamic-fields/dynamic-field-control";
import type { RecordsResponse } from "../workspace/workspace-types";
import type { ModuleViewProps } from "./project-types";
import { RecordComposerSheet } from "./record-composer-sheet";
import { RecordDocuments } from "./record-documents";

import type { TenantMember } from "@sharebrain/contracts";

export function TimelineModule({ projectId, moduleId, module, onNavigate, readOnly = false }: ModuleViewProps) {
  const [composerOpen, setComposerOpen] = useState(false);
  const records = useQuery({
    queryKey: queryKeys.records(projectId, moduleId),
    queryFn: () => apiRequest<RecordsResponse>(`/api/projects/${projectId}/modules/${moduleId}/records`),
  });
  const members = useQuery({
    queryKey: queryKeys.members,
    queryFn: () => apiRequest<{ items: TenantMember[] }>("/api/members"),
    enabled: module?.fields.some((field) => field.type === "user") ?? false,
  });
  const recordItems = records.data?.items ?? [];

  return (
    <div className="module-page">
      <div className="module-header flex items-start justify-between gap-6 border-b border-border-subtle pb-6">
        <PageTitle
          className="mb-0"
          title={module?.name ?? m.module_timeline_label()}
          description={m.module_timeline_description()}
        />
        {!readOnly ? (
          <Button className="mt-0.5 shrink-0" size="sm" onClick={() => setComposerOpen(true)}>
            <Plus />
            {m.timeline_create_placeholder()}
          </Button>
        ) : null}
      </div>
      <div className={recordItems.length ? "timeline-list mt-7" : ""}>
        {recordItems.length > 0 ? (
          recordItems.map((record) => {
            const properties = (module?.fields ?? []).flatMap((field) => {
              const displayValue = formatModuleFieldValue(field, record.values[field.id], members.data?.items);
              return displayValue ? [{ field, displayValue }] : [];
            });
            return (
              <article className="timeline-item" key={record.id}>
                <div className="timeline-marker" aria-hidden="true" />
                <time>{new Date(record.occurredAt).toLocaleString()}</time>
                <RecordTitleEditor
                  projectId={projectId}
                  moduleId={moduleId}
                  recordId={record.id}
                  title={record.title}
                  readOnly={readOnly}
                />
                {properties.length ? (
                  <dl className="record-values">
                    {properties.map(({ field, displayValue }) => (
                      <div className="record-property" key={field.id}>
                        <dt>{field.label}</dt>
                        <dd>{displayValue}</dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
                <RecordDocuments
                  readOnly={readOnly}
                  projectId={projectId}
                  moduleId={moduleId}
                  recordId={record.id}
                  onNavigate={onNavigate}
                />
              </article>
            );
          })
        ) : (
          <NotionEmpty className="flex min-h-32 items-center justify-center border-b border-border-subtle px-4 py-10 text-sm">
            {m.module_no_records()}
          </NotionEmpty>
        )}
      </div>
      {!readOnly ? (
        <RecordComposerSheet
          open={composerOpen}
          onOpenChange={setComposerOpen}
          projectId={projectId}
          moduleId={moduleId}
          fields={module?.fields ?? []}
        />
      ) : null}
    </div>
  );
}

function RecordTitleEditor({
  projectId,
  moduleId,
  recordId,
  title,
  readOnly,
}: {
  projectId: string;
  moduleId: string;
  recordId: string;
  title: string;
  readOnly: boolean;
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(title);
  const update = useMutation({
    onError: () => {
      setValue(title);
      setEditing(false);
    },
    mutationFn: () =>
      apiRequest(`/api/module-records/${recordId}`, { method: "PATCH", body: { title: value.trim() } }),
    async onSuccess() {
      setEditing(false);
      await queryClient.invalidateQueries({ queryKey: queryKeys.records(projectId, moduleId) });
    },
  });
  if (!editing || readOnly)
    return (
      <div className="group flex items-center gap-2">
        <h2>{title}</h2>
        {update.isError && <span role="alert">{m.project_action_error()}</span>}
        {!readOnly ? (
          <button
            type="button"
            aria-label={m.project_rename()}
            className="rounded p-1 text-muted-foreground opacity-0 hover:bg-accent group-hover:opacity-100 focus:opacity-100"
            onClick={() => {
              setValue(title);
              setEditing(true);
            }}
          >
            <Pencil size={14} />
          </button>
        ) : null}
      </div>
    );
  const save = () => {
    if (value.trim() && value.trim() !== title) update.mutate();
    else setEditing(false);
  };
  return (
    <form
      className="my-2 flex max-w-xl items-center gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <input
        autoFocus
        className="min-w-0 flex-1 rounded border border-border-subtle bg-background px-2 py-1 text-lg font-semibold"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => {
          if (!update.isPending) save();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setEditing(false);
            setValue(title);
          }
        }}
      />
      <button
        type="submit"
        aria-label={m.common_save()}
        disabled={update.isPending || !value.trim()}
        className="rounded p-1.5 hover:bg-accent"
      >
        <Check size={15} />
      </button>
      <button
        type="button"
        aria-label={m.common_cancel()}
        className="rounded p-1.5 hover:bg-accent"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          setEditing(false);
          setValue(title);
        }}
      >
        <X size={15} />
      </button>
    </form>
  );
}
