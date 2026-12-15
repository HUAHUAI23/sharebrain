import type { DocumentRelation } from "@sharebrain/contracts";
import { m } from "@sharebrain/i18n";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@sharebrain/ui/components/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@sharebrain/ui/components/sheet";
import { FileText, Link2, Plus } from "lucide-react";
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
  onClose,
  onNavigate,
}: {
  documentId: string;
  readOnly: boolean;
  onClose: () => void;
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
    <Sheet
      open
      onOpenChange={(visible) => {
        if (!visible) onClose();
      }}
    >
      <SheetContent className="w-full shadow-sm sm:max-w-84">
        <SheetHeader className="border-b border-border-subtle">
          <SheetTitle className="flex items-center gap-2 text-sm">
            <Link2 size={16} />
            {m.document_relations_title()}
          </SheetTitle>
          <SheetDescription className="sr-only">{m.document_relation_link()}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {relations.isPending && <p className="p-2 text-sm text-muted-foreground">{m.workspace_loading()}</p>}
          {relations.isError && (
            <Button variant="outline" size="sm" onClick={() => void relations.refetch()}>
              {m.common_retry()}
            </Button>
          )}
          {!readOnly && (
            <Button
              className="w-full justify-start"
              size="sm"
              variant="outline"
              onClick={() => {
                action.reset();
                setOpen(true);
              }}
            >
              <Plus />
              {m.document_relation_add()}
            </Button>
          )}
          {relations.isSuccess && !items.length && (
            <p className="py-8 text-center text-sm text-muted-foreground">{m.document_relations_empty()}</p>
          )}
          {groups.map(
            ([label, rows]) =>
              rows.length > 0 && (
                <section key={label}>
                  <h3 className="mt-5 mb-1 px-2 text-xs font-medium text-muted-foreground">
                    {label} · {rows.length}
                  </h3>
                  {rows.map((item) => (
                    <div className="flex items-center gap-2 rounded p-1.5 text-xs hover:bg-accent" key={item.id}>
                      <FileText size={15} className="shrink-0 text-muted-foreground" />
                      <button
                        className="min-w-0 flex-1 text-left text-sm"
                        onClick={() => onNavigate({ type: "document-lookup", documentId: item.targetDocumentId })}
                      >
                        <span className="block truncate font-medium">{item.targetTitle}</span>
                        <span className="block truncate text-xs text-muted-foreground">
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
        </div>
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
      </SheetContent>
    </Sheet>
  );
}
