import type { DocumentRelation } from "@sharebrain/contracts";
import { m } from "@sharebrain/i18n";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@sharebrain/ui/components/dialog";
import { Button } from "@sharebrain/ui/components/button";
import { Input } from "@sharebrain/ui/components/input";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, useEffect } from "react";
import { apiRequest } from "../../lib/api-client";
import type { WorkspaceView, SearchResponse } from "../workspace/workspace-types";
import { useActionDialog } from "../workspace/actions";

export function DocumentRelationsPanel({
  documentId,
  readOnly,
  onNavigate,
}: {
  documentId: string;
  readOnly: boolean;
  onNavigate: (view: WorkspaceView) => void;
}) {
  const client = useQueryClient();
  const { ask, dialog } = useActionDialog();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [q, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQuery(input.trim()), 200);
    return () => clearTimeout(timer);
  }, [input]);
  const root = "/api/documents/" + documentId + "/relations";
  const relations = useQuery({
    queryKey: ["relations", documentId],
    queryFn: () => apiRequest<{ items: DocumentRelation[] }>(root),
  });
  const search = useQuery({
    queryKey: ["search", "documents", q],
    queryFn: () => apiRequest<SearchResponse>("/api/search?type=document&q=" + encodeURIComponent(q)),
    enabled: open && !!q,
  });
  const action = useMutation({
    mutationFn: ({ id, remove }: { id: string; remove?: boolean }) =>
      remove
        ? apiRequest(root + "/" + id, { method: "DELETE" })
        : apiRequest(root, { method: "POST", body: { targetDocumentId: id, relation: "links" } }),
    onSuccess: async () => {
      setOpen(false);
      setInput("");
      await Promise.all(
        [["relations"], ["knowledge", "graph"]].map((queryKey) => client.invalidateQueries({ queryKey })),
      );
    },
  });
  const items = relations.data?.items ?? [];
  const manual = items.filter((i) => i.direction === "outgoing" && i.origin === "user");
  const candidates =
    search.data?.items.filter(
      (i) =>
        i.documentId && i.documentId !== documentId && !manual.some((r) => r.targetDocumentId === i.documentId),
    ) ?? [];
  const groups: [string, DocumentRelation[]][] = [
    [m.document_relation_manual(), manual],
    [m.workspace_parser(), items.filter((i) => i.direction === "outgoing" && i.origin === "parser")],
    [m.workspace_backlinks(), items.filter((i) => i.direction === "incoming")],
    [
      m.document_relation_similar(),
      items.filter((i) => i.direction === "both").sort((a, b) => b.weight - a.weight),
    ],
  ];
  return (
    <>
      <details className="fixed bottom-4 right-4 z-20 max-h-[60vh] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto rounded-lg border border-border-subtle bg-background/95 p-3 shadow-lg">
        <summary className="cursor-pointer text-sm font-medium">
          {m.document_relations_title()} ({items.length})
        </summary>
        {relations.isError && <p role="alert">{m.project_action_error()}</p>}
        {!readOnly && (
          <Button
            className="my-2"
            size="sm"
            variant="outline"
            onClick={() => {
              action.reset();
              setOpen(true);
            }}
          >
            {m.document_relation_add()}
          </Button>
        )}
        {groups.map(
          ([label, rows]) =>
            rows.length > 0 && (
              <section key={label}>
                <h3 className="my-2 text-xs font-medium text-muted-foreground">
                  {label} · {rows.length}
                </h3>
                {rows.map((item) => (
                  <div className="flex items-center gap-2 rounded p-1.5 text-xs hover:bg-accent" key={item.id}>
                    <button
                      className="min-w-0 flex-1 text-left"
                      onClick={() => onNavigate({ type: "document-lookup", documentId: item.targetDocumentId })}
                    >
                      <span className="block truncate font-medium">{item.targetTitle}</span>
                      <span className="block truncate text-muted-foreground">
                        {item.targetProjectName} ·{" "}
                        {item.origin === "embedding"
                          ? Math.round(item.weight * 100) + "%"
                          : item.origin === "parser"
                            ? m.workspace_parser()
                            : m.document_relation_manual()}
                      </span>
                    </button>
                    {!readOnly && item.direction === "outgoing" && item.origin === "user" && (
                      <button
                        className="text-destructive"
                        onClick={() =>
                          ask({
                            title: m.workspace_detach(),
                            description: item.targetTitle,
                            danger: true,
                            submit: () => action.mutateAsync({ id: item.id, remove: true }),
                          })
                        }
                      >
                        {m.workspace_detach()}
                      </button>
                    )}
                  </div>
                ))}
              </section>
            ),
        )}
      </details>
      {dialog}
      {open && (
        <Dialog open onOpenChange={setOpen}>
          <DialogContent>
            <DialogTitle>{m.document_relation_add()}</DialogTitle>
            <DialogDescription>{m.workspace_find()}</DialogDescription>
            <Input
              autoFocus
              aria-label={m.workspace_find()}
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
            <div className="grid max-h-[45vh] min-w-0 overflow-y-auto text-sm">
              {search.isError || action.isError ? (
                <p role="alert">{m.project_action_error()}</p>
              ) : q !== input.trim() || search.isFetching ? (
                m.workspace_loading()
              ) : !q ? null : !candidates.length ? (
                m.workspace_empty()
              ) : (
                candidates.map((i) => (
                  <button
                    key={i.id}
                    className="min-w-0 rounded p-2 text-left hover:bg-accent"
                    disabled={action.isPending}
                    onClick={() => {
                      if (i.documentId) action.mutate({ id: i.documentId });
                    }}
                  >
                    <span className="block truncate">{i.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[i.projectName, ...(i.breadcrumb ?? [])].join(" / ")}
                    </span>
                  </button>
                ))
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
