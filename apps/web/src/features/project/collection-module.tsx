import { m } from "@sharebrain/i18n";
import { Input } from "@sharebrain/ui/components/input";
import { Button } from "@sharebrain/ui/components/button";
import { Sheet, SheetContent, SheetTitle } from "@sharebrain/ui/components/sheet";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@sharebrain/ui/components/dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Folder, FileText, FolderPlus, Plus } from "lucide-react";
import { useState, useEffect, useMemo, useRef } from "react";
import { PageTitle } from "../../components/page-title";
import { apiRequest, queryKeys, refreshDocuments, ApiClientError } from "../../lib/api-client";
import { ActionMenu, useActionDialog } from "../workspace/actions";
import type { DocumentFoldersResponse } from "../workspace/workspace-types";
import type { ModuleViewProps } from "./project-types";

type Entry = { kind: "document" | "folder"; id: string; name: string; parent: string | null };
type Leaf = { id: string; title: string; folderId: string | null };
function readExpanded(key: string): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export function CollectionModule({
  projectId,
  moduleId,
  module,
  folderId,
  readOnly = false,
  onNavigate,
}: ModuleViewProps & { folderId?: string | undefined }) {
  const client = useQueryClient();
  const { ask, dialog } = useActionDialog();
  const current = folderId ?? null;
  const base = `/api/projects/${projectId}`;
  const storageKey = `expanded:${projectId}:${moduleId}`;
  const [expanded, setExpanded] = useState(() => readExpanded(storageKey));
  const [sheet, setSheet] = useState(false);
  const [moving, setMoving] = useState<Entry | null>(null);
  const [filter, setFilter] = useState("");
  const [edit, setEdit] = useState("");
  const [notice, setNotice] = useState("");
  const drag = useRef<Entry | null>(null);
  const folders = useQuery({
    queryKey: queryKeys.folders(projectId, moduleId),
    queryFn: () => apiRequest<DocumentFoldersResponse>(base + "/folders?moduleId=" + moduleId),
  });
  const docs = useQuery({
    queryKey: [...queryKeys.moduleDocuments(projectId, moduleId), "tree"],
    queryFn: () => apiRequest<{ items: Leaf[] }>(base + "/modules/" + moduleId + "/tree-documents"),
  });
  const { children, byId } = useMemo(() => {
    const byId = new Map<string, Entry>();
    const children = new Map<string | null, Entry[]>();
    function add(entry: Entry) {
      byId.set(entry.id, entry);
      const group = children.get(entry.parent) ?? [];
      group.push(entry);
      children.set(entry.parent, group);
    }
    for (const f of folders.data?.items ?? [])
      add({ id: f.id, name: f.name, parent: f.parentFolderId, kind: "folder" });
    for (const d of docs.data?.items ?? []) add({ id: d.id, name: d.title, parent: d.folderId, kind: "document" });
    return { children, byId };
  }, [folders.data, docs.data]);
  function path(id: string | null) {
    const result: Entry[] = [];
    const seen = new Set<string>();
    while (id && !seen.has(id)) {
      seen.add(id);
      const entry = byId.get(id);
      if (!entry) break;
      result.unshift(entry);
      id = entry.parent;
    }
    return result;
  }
  useEffect(() => {
    if (current && folders.data) setExpanded((old) => [...new Set([...old, ...path(current).map((i) => i.id)])]);
  }, [current, folders.data]);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(expanded));
    } catch {}
  }, [expanded, storageKey]);
  function openFolder(id: string | null) {
    setSheet(false);
    setEdit("");
    onNavigate({ type: "project", projectId, moduleId, ...(id ? { folderId: id } : {}) });
  }
  function openDocument(id: string) {
    onNavigate({ type: "document", projectId, moduleId, documentId: id });
  }
  const change = useMutation({
    mutationFn: ({ url, method, body }: { url: string; method: "POST" | "PATCH" | "DELETE"; body?: unknown }) =>
      apiRequest<{ id: string }>(url, { method, body }),
    onMutate: () => setNotice(""),
    onSuccess: async () => {
      await refreshDocuments(client, projectId, moduleId);
      setMoving(null);
      setEdit("");
    },
  });
  const error =
    change.error instanceof ApiClientError
      ? change.error.message
      : change.isError || folders.isError || docs.isError
        ? m.project_action_error()
        : "";
  function create(parent: string | null, kind: Entry["kind"]) {
    const folder = kind === "folder";
    ask({
      title: folder ? m.document_folder_create() : m.document_create_aria(),
      description:
        path(parent)
          .map((e) => e.name)
          .join(" / ") || m.document_folders_root(),
      initial: "",
      submit: async (value) => {
        const created = await change.mutateAsync({
          url: base + (folder ? "/folders" : "/documents"),
          method: "POST",
          body: folder
            ? { moduleId, parentFolderId: parent, name: value }
            : { moduleId, folderId: parent, title: value },
        });
        if (folder) openFolder(created.id);
        else openDocument(created.id);
      },
    });
  }
  function url(item: Entry) {
    return (item.kind === "folder" ? "/api/document-folders/" : "/api/documents/") + item.id;
  }
  function canMove(item: Entry, target: string | null) {
    return item.parent !== target && !path(target).some((p) => p.id === item.id);
  }
  function move(item: Entry, target: string | null) {
    if (!canMove(item, target)) return;
    change.mutate(
      {
        url: url(item) + "/move",
        method: "POST",
        body: item.kind === "folder" ? { parentFolderId: target } : { folderId: target },
      },
      {
        onSuccess: () => {
          if (target) setExpanded((old) => [...new Set([...old, target])]);
        },
      },
    );
  }
  const positions = useMemo(() => {
    const positions = new Map<string, { index: number; ids: string[] }>();
    for (const rows of children.values()) {
      const groups: { folder: string[]; document: string[] } = { folder: [], document: [] };
      for (const entry of rows) {
        const ids = groups[entry.kind];
        positions.set(entry.id, { index: ids.length, ids });
        ids.push(entry.id);
      }
    }
    return positions;
  }, [children]);
  function order(item: Entry, index: number) {
    const ids = [...(positions.get(item.id)?.ids ?? [])];
    const from = ids.indexOf(item.id);
    if (from < 0 || index === from || index < 0 || index >= ids.length) return;
    ids.splice(from, 1);
    ids.splice(index, 0, item.id);
    change.mutate({
      url: base + "/modules/" + moduleId + "/tree-order",
      method: "POST",
      body: { kind: item.kind, folderId: item.parent, ids },
    });
  }
  function remove(item: Entry) {
    ask({
      title: m.editor_menu_delete(),
      description: item.name + "\n" + m.workspace_folder_delete(),
      danger: true,
      submit: async () => {
        await change.mutateAsync({ url: url(item), method: "DELETE" });
        if (current === item.id) openFolder(item.parent);
      },
    });
  }
  function copy(item: Entry) {
    const prefix = location.origin + "/projects/" + projectId + "/modules/" + moduleId;
    navigator.clipboard.writeText(prefix + (item.kind === "folder" ? "?folderId=" : "/documents/") + item.id).then(
      () => setNotice(m.workspace_copied()),
      () => setNotice(m.project_action_error()),
    );
  }
  function row(item: Entry, depth: number, tree: boolean) {
    const folder = item.kind === "folder";
    const Icon = folder ? Folder : FileText;
    const isOpen = expanded.includes(item.id);
    const key = (tree ? "tree" : "list") + item.id;
    const { ids, index } = positions.get(item.id)!;
    return (
      <div key={item.id}>
        <div
          className={
            "flex min-w-0 items-center gap-1 rounded-md pr-1 text-[13px] hover:bg-accent/70 " +
            (tree ? "min-h-9 " : "min-h-11 ") +
            (current === item.id ? "bg-accent font-medium" : "")
          }
          style={{ paddingLeft: tree ? Math.min(84, depth * 13) : 12 }}
          draggable={!readOnly && !edit}
          onDragStart={(e) => {
            drag.current = item;
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", item.name);
          }}
          onDragEnd={() => {
            drag.current = null;
          }}
          onDragOver={(e) => {
            if (drag.current) e.preventDefault();
          }}
          onDrop={(e) => {
            e.preventDefault();
            const source = drag.current;
            drag.current = null;
            if (!source || readOnly || source.id === item.id) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const middle = Math.abs((e.clientY - rect.top) / rect.height - 0.5) < 0.28;
            if (folder && (middle || source.kind !== item.kind || source.parent !== item.parent))
              move(source, item.id);
            else if (source.kind === item.kind && source.parent === item.parent) order(source, index);
          }}
        >
          {tree && folder ? (
            <button
              className="grid size-6 shrink-0 place-items-center rounded hover:bg-muted"
              aria-expanded={isOpen}
              aria-label={m.workspace_toggle() + " · " + item.name}
              onClick={() =>
                setExpanded((prev) => (isOpen ? prev.filter((id) => id !== item.id) : [...prev, item.id]))
              }
            >
              {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          ) : tree ? (
            <span className="size-6 shrink-0" />
          ) : null}
          <Icon size={15} className="shrink-0 text-muted-foreground" />
          {edit === key ? (
            <InlineName
              value={item.name}
              close={() => setEdit("")}
              pending={change.isPending}
              save={(name) =>
                change.mutate({ url: url(item), method: "PATCH", body: folder ? { name } : { title: name } })
              }
            />
          ) : (
            <button
              className="min-w-0 flex-1 truncate px-1 py-2 text-left"
              title={item.name}
              onClick={() => (folder ? openFolder(item.id) : openDocument(item.id))}
            >
              {item.name}
            </button>
          )}
          <ActionMenu
            name={item.name}
            items={[
              !readOnly && folder && { label: m.document_create_aria(), run: () => create(item.id, "document") },
              !readOnly && folder && { label: m.document_folder_create(), run: () => create(item.id, "folder") },
              !readOnly && { label: m.project_rename(), run: () => setEdit(key) },
              !readOnly && {
                label: m.document_move_to_folder(),
                run: () => {
                  change.reset();
                  setFilter("");
                  setMoving(item);
                },
              },
              !readOnly &&
                ids.length > 1 && {
                  label: m.common_move_up(),
                  disabled: index === 0,
                  run: () => order(item, index - 1),
                },
              !readOnly &&
                ids.length > 1 && {
                  label: m.common_move_down(),
                  disabled: index === ids.length - 1,
                  run: () => order(item, index + 1),
                },
              { label: m.workspace_copy(), run: () => copy(item) },
              !readOnly && folder && { label: m.editor_menu_delete(), danger: true, run: () => remove(item) },
            ]}
          />
        </div>
        {tree && folder && isOpen && (children.get(item.id) ?? []).map((child) => row(child, depth + 1, true))}
      </div>
    );
  }
  const tree = (
    <div className="max-h-[72vh] min-w-0 overflow-y-auto rounded-lg border border-border-subtle p-1.5">
      <button
        className="flex w-full items-center gap-2 rounded-md p-2 text-sm font-medium hover:bg-accent"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (drag.current && !readOnly) move(drag.current, null);
          drag.current = null;
        }}
        onClick={() => openFolder(null)}
      >
        <Folder size={15} />
        {m.document_folders_root()}
      </button>
      {(children.get(null) ?? []).map((item) => row(item, 0, true))}
      {sheet && error && <p role="alert">{error}</p>}
    </div>
  );
  const destinations = moving
    ? [null, ...(folders.data?.items ?? []).map((f) => f.id)]
        .filter((id) => canMove(moving, id))
        .map((id) => ({
          id,
          label:
            path(id)
              .map((e) => e.name)
              .join(" / ") || m.document_folders_root(),
        }))
        .filter((d) => d.label.toLowerCase().includes(filter.trim().toLowerCase()))
    : [];
  return (
    <div className="module-page">
      <PageTitle
        title={module?.name ?? m.module_collection_label()}
        description={module?.description || m.module_collection_description()}
      />
      <div className="grid min-w-0 gap-4 lg:grid-cols-[230px_minmax(0,1fr)]">
        <aside className="hidden min-w-0 lg:block">{tree}</aside>
        <section className="min-w-0">
          <Button variant="outline" className="mb-3 w-full lg:hidden" onClick={() => setSheet(true)}>
            <Folder />
            {m.document_folders_title()}
          </Button>
          <Sheet open={sheet} onOpenChange={setSheet}>
            <SheetContent side="bottom">
              <SheetTitle>{m.document_folders_title()}</SheetTitle>
              {sheet && tree}
            </SheetContent>
          </Sheet>
          <nav
            aria-label={m.document_folders_breadcrumb()}
            className="mb-3 flex flex-wrap items-center gap-1 text-xs text-muted-foreground"
          >
            <button onClick={() => openFolder(null)}>{m.document_folders_root()}</button>
            {path(current).map((i) => (
              <button className="flex max-w-full items-center gap-1" key={i.id} onClick={() => openFolder(i.id)}>
                <ChevronRight size={12} />
                <span className="truncate">{i.name}</span>
              </button>
            ))}
          </nav>
          {!readOnly && (
            <div className="mb-3 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => create(current, "document")}>
                <Plus />
                {m.document_create_aria()}
              </Button>
              <Button size="sm" variant="outline" onClick={() => create(current, "folder")}>
                <FolderPlus />
                {m.document_folder_create()}
              </Button>
            </div>
          )}
          <div className="divide-y divide-border-subtle rounded-lg border border-border-subtle">
            {children.get(current)?.map((item) => row(item, 0, false)) ?? (
              <p className="p-6 text-center text-sm text-muted-foreground">
                {docs.isPending || folders.isPending ? m.workspace_loading() : m.module_no_documents()}
              </p>
            )}
          </div>
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="mt-2 text-xs">
              {notice}
            </p>
          )}
        </section>
      </div>
      {dialog}
      {moving && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setMoving(null);
          }}
        >
          <DialogContent>
            <DialogTitle>{m.document_move_to_folder()}</DialogTitle>
            <DialogDescription className="truncate">{moving.name}</DialogDescription>
            <Input
              autoFocus
              placeholder={m.workspace_search()}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            <div className="grid max-h-[45vh] min-w-0 overflow-y-auto">
              {destinations.map((d) => (
                <button
                  className="flex items-center gap-2 rounded p-2 text-left text-sm hover:bg-accent"
                  key={d.id ?? "root"}
                  disabled={change.isPending}
                  onClick={() => move(moving, d.id)}
                >
                  <Folder size={15} className="shrink-0" />
                  <span className="break-all">{d.label}</span>
                </button>
              ))}
              {!destinations.length && m.workspace_empty()}
            </div>
            {error && <p role="alert">{error}</p>}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function InlineName({
  value,
  close,
  save,
  pending,
}: {
  value: string;
  close: () => void;
  save: (name: string) => void;
  pending: boolean;
}) {
  const [name, setName] = useState(value);
  const cancelled = useRef(false);
  return (
    <Input
      autoFocus
      className="h-8 min-w-0 flex-1"
      onFocus={(e) => e.target.select()}
      aria-label={m.project_rename()}
      value={name}
      readOnly={pending}
      onChange={(e) => setName(e.target.value)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") {
          cancelled.current = true;
          close();
        } else if (e.key === "Enter") e.currentTarget.blur();
      }}
      onBlur={() => {
        if (cancelled.current || pending) return;
        if (!name.trim() || name.trim() === value) close();
        else save(name.trim());
      }}
    />
  );
}
