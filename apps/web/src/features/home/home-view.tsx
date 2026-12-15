import { Tabs, TabsContent, TabsList, TabsTrigger } from "@sharebrain/ui/components/tabs";
import { Button } from "@sharebrain/ui/components/button";
import { Skeleton } from "@sharebrain/ui/components/skeleton";
import { ActionMenu, useActionDialog } from "../workspace/actions";
import { Input } from "@sharebrain/ui/components/input";
import { getLocale, m } from "@sharebrain/i18n";
import { NotionCreateRow } from "@sharebrain/ui/components/notion-create-row";
import { NotionEmpty, NotionIcon, NotionList, NotionListRow, NotionText } from "@sharebrain/ui/components/notion";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Clock3, FileText, FolderOpen, Search, Trash2, X } from "lucide-react";
import { useState } from "react";

import { ApiClientError, apiRequest, queryKeys } from "../../lib/api-client";
import { AccountMenu } from "../account/account-menu";
import type {
  ProjectsResponse,
  RecentsResponse,
  SearchResponse,
  WorkspaceView,
} from "../workspace/workspace-types";

type HomeViewProps = {
  onNavigate: (view: WorkspaceView) => void;
};

type ProjectTab = "active" | "recent" | "archived" | "trash";

function projectListOptions(tab: ProjectTab) {
  return queryOptions({
    queryKey: tab === "recent" ? queryKeys.recents : [...queryKeys.projects, tab],
    queryFn: (): Promise<ProjectsResponse | RecentsResponse> =>
      tab === "recent"
        ? apiRequest<RecentsResponse>("/api/me/recents")
        : apiRequest<ProjectsResponse>(`/api/projects?status=${tab}`),
  });
}

export function HomeView({ onNavigate }: HomeViewProps) {
  const { ask, dialog } = useActionDialog();
  const [projectName, setProjectName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const tabs = [
    { value: "recent", label: m.home_recent_short(), icon: Clock3, empty: m.home_no_recent() },
    { value: "active", label: m.project_status_active(), icon: FolderOpen, empty: m.home_no_projects() },
    { value: "archived", label: m.project_status_archived(), icon: Archive, empty: m.home_no_archived() },
    { value: "trash", label: m.project_status_trash(), icon: Trash2, empty: m.home_no_trash() },
  ] as const;
  const [view, setView] = useState<ProjectTab>("active");
  const recentOnly = view === "recent";
  const selectedIndex = tabs.findIndex((tab) => tab.value === view);
  const [actionError, setActionError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const query = useQuery(projectListOptions(view));
  const searchResults = useQuery({
    queryKey: queryKeys.search(search),
    queryFn: () => apiRequest<SearchResponse>(`/api/search?q=${encodeURIComponent(search)}`),
    enabled: search.trim().length > 0,
  });
  const createProject = useMutation({
    mutationFn: (name: string) =>
      apiRequest<{ id: string }>("/api/projects", {
        method: "POST",
        body: { name },
      }),
    async onSuccess(project) {
      setProjectName("");
      setCreateError(null);
      await queryClient.invalidateQueries({ queryKey: queryKeys.projects });
      await queryClient.invalidateQueries({ queryKey: queryKeys.recents });
      onNavigate({ type: "project", projectId: project.id });
    },
    onError(error) {
      setCreateError(error instanceof ApiClientError ? error.message : m.project_create_error());
    },
  });

  const projectAction = useMutation({
    mutationFn: ({
      projectId,
      action,
      body,
    }: {
      projectId: string;
      action: "rename" | "archive" | "restore" | "delete" | "purge";
      body?: unknown;
    }) => {
      const paths = {
        rename: `/api/projects/${projectId}`,
        archive: `/api/projects/${projectId}/archive`,
        restore: `/api/projects/${projectId}/restore`,
        delete: `/api/projects/${projectId}`,
        purge: `/api/projects/${projectId}/permanent`,
      };
      const methods = {
        rename: "PATCH",
        archive: "POST",
        restore: "POST",
        delete: "DELETE",
        purge: "DELETE",
      } as const;
      return apiRequest(paths[action], { method: methods[action], ...(body === undefined ? {} : { body }) });
    },
    async onSuccess() {
      setActionError(null);
      await queryClient.invalidateQueries({ queryKey: ["search"] });
      await queryClient.invalidateQueries({ queryKey: ["relations"] });
      await queryClient.invalidateQueries({ queryKey: queryKeys.projects });
      await queryClient.invalidateQueries({ queryKey: queryKeys.recents });
    },
    onError(error) {
      setActionError(error instanceof ApiClientError ? error.message : m.project_action_error());
    },
  });

  const listed = query.data?.items ?? [];
  const date = new Intl.DateTimeFormat(getLocale(), { month: "short", day: "numeric", year: "numeric" });
  return (
    <main className="home-shell">
      <header className="home-topbar">
        <AccountMenu />
      </header>

      <section className="home-center">
        <div className="home-search">
          <Search size={16} aria-hidden />
          <Input
            className="h-9.5 border-0 bg-transparent p-0 shadow-none hover:bg-transparent focus-visible:border-transparent focus-visible:bg-transparent focus-visible:ring-0"
            onKeyDown={(event) => {
              if (event.key === "Escape") setSearch("");
            }}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label={m.home_search_aria()}
            placeholder={m.home_search_placeholder()}
          />
          {search && (
            <Button aria-label={m.common_cancel()} size="icon-sm" variant="ghost" onClick={() => setSearch("")}>
              <X />
            </Button>
          )}
        </div>

        {search.trim().length > 0 && (
          <div className="search-popover">
            {searchResults.isPending ? (
              <NotionEmpty>{m.workspace_loading()}</NotionEmpty>
            ) : searchResults.isError ? (
              <NotionEmpty role="alert">{m.project_action_error()}</NotionEmpty>
            ) : (searchResults.data?.items ?? []).length > 0 ? (
              (searchResults.data?.items ?? []).map((item) => (
                <button
                  type="button"
                  className="grid min-h-8 grid-cols-[18px_minmax(0,1fr)] items-start gap-2 rounded-md border-0 bg-transparent p-2 text-left hover:bg-accent"
                  key={item.id}
                  onClick={() => {
                    if (item.documentId) {
                      onNavigate({ type: "document-lookup", documentId: item.documentId });
                    } else if (item.projectId) {
                      onNavigate({ type: "project", projectId: item.projectId });
                    }
                  }}
                >
                  <FileText size={15} />
                  <NotionText
                    title={item.title}
                    description={[...(item.breadcrumb ?? []), item.snippet || item.entityType]
                      .filter(Boolean)
                      .join(" / ")}
                  />
                </button>
              ))
            ) : (
              <NotionEmpty>{m.home_no_search_results()}</NotionEmpty>
            )}
          </div>
        )}

        <Tabs
          className="min-w-0 gap-1 pb-20"
          value={view}
          onValueChange={(value) => {
            const tab = tabs.find((t) => t.value === value);
            if (tab) {
              setView(tab.value);
              setActionError(null);
            }
          }}
        >
          <div className="flex items-center justify-between border-b border-border-subtle">
            <TabsList
              variant="line"
              aria-label={m.workspace_all()}
              className="relative grid w-full grid-cols-4 gap-0 px-0 sm:w-fit"
            >
              {tabs.map(({ value, label, icon: Icon }) => (
                <TabsTrigger
                  key={value}
                  value={value}
                  onPointerEnter={(event) => {
                    if (event.pointerType === "mouse" && value !== view) {
                      void queryClient.prefetchQuery(projectListOptions(value));
                    }
                  }}
                  className="min-w-0 px-0 text-xs font-medium text-muted-foreground transition-colors after:hidden sm:px-3 sm:text-sm"
                >
                  <Icon className="hidden size-3.5 sm:block" aria-hidden />
                  {label}
                </TabsTrigger>
              ))}
              <span
                aria-hidden
                className="pointer-events-none absolute -bottom-px left-0 h-0.5 w-1/4 bg-foreground transition-transform duration-150 ease-out motion-reduce:transition-none"
                style={{ transform: `translateX(${selectedIndex * 100}%)` }}
              />
            </TabsList>
            <span className="hidden pr-11 text-xs text-muted-foreground sm:block">
              {recentOnly ? m.home_last_visit() : m.home_last_update()}
            </span>
          </div>
          <TabsContent value={view} className="min-h-16 min-w-0" aria-busy={query.isPending}>
            {actionError ? (
              <p role="alert" className="mb-2 text-xs text-destructive">
                {actionError}
              </p>
            ) : null}
            <NotionList className="min-w-0 grid-cols-1">
              {query.isPending ? (
                <div key={view} className="transition-opacity delay-150 starting:opacity-0">
                  <Skeleton className="my-2 h-12" />
                </div>
              ) : query.isError ? (
                <Button variant="ghost" onClick={() => void query.refetch()}>
                  {m.common_retry()}
                </Button>
              ) : listed.length > 0 ? (
                listed.map((project) => {
                  const time =
                    recentOnly && "lastViewedAt" in project && typeof project.lastViewedAt === "string"
                      ? project.lastViewedAt
                      : project.updatedAt;
                  return (
                    <NotionListRow asChild className="grid-cols-[minmax(0,1fr)_auto] gap-2 px-1" key={project.id}>
                      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1">
                        <button
                          type="button"
                          className="flex min-h-16 min-w-0 items-center gap-3 rounded-md px-1 py-2 text-left"
                          disabled={view === "trash"}
                          onClick={() => onNavigate({ type: "project", projectId: project.id })}
                        >
                          <NotionIcon aria-hidden className="size-9 bg-muted text-sm">
                            {Array.from(project.name)[0]?.toUpperCase()}
                          </NotionIcon>
                          <NotionText
                            className="flex-1 gap-1"
                            titleClassName="text-sm"
                            title={project.name}
                            description={project.description}
                          />
                          <time
                            className="hidden shrink-0 text-xs tabular-nums text-muted-foreground sm:block"
                            dateTime={time}
                          >
                            {date.format(new Date(time))}
                          </time>
                        </button>
                        <ActionMenu
                          name={project.name}
                          items={[
                            view !== "trash" && {
                              label: m.project_settings_title(),
                              run: () => onNavigate({ type: "project-settings", projectId: project.id }),
                            },
                            project.capabilities?.canRename && {
                              label: m.project_rename(),
                              run: () =>
                                ask({
                                  title: m.project_rename(),
                                  description: m.project_rename_prompt(),
                                  initial: project.name,
                                  submit: (name) =>
                                    projectAction.mutateAsync({
                                      projectId: project.id,
                                      action: "rename",
                                      body: { name },
                                    }),
                                }),
                            },
                            project.capabilities?.canArchive && {
                              label: m.project_archive(),
                              run: () => projectAction.mutate({ projectId: project.id, action: "archive" }),
                            },
                            project.capabilities?.canRestore && {
                              label: m.project_restore(),
                              run: () => projectAction.mutate({ projectId: project.id, action: "restore" }),
                            },
                            project.capabilities?.canDelete && {
                              label: m.project_delete(),
                              danger: true,
                              run: () =>
                                ask({
                                  title: m.project_delete(),
                                  description: m.project_delete_confirm({ name: project.name }),
                                  danger: true,
                                  submit: () =>
                                    projectAction.mutateAsync({ projectId: project.id, action: "delete" }),
                                }),
                            },
                            project.capabilities?.canPurge && {
                              label: m.project_purge(),
                              danger: true,
                              run: () =>
                                ask({
                                  title: m.project_purge(),
                                  description:
                                    m.workspace_purge() + "\n" + m.project_purge_confirm() + " · " + project.name,
                                  confirm: project.name,
                                  danger: true,
                                  submit: (confirmName) =>
                                    projectAction.mutateAsync({
                                      projectId: project.id,
                                      action: "purge",
                                      body: { confirmName },
                                    }),
                                }),
                            },
                          ]}
                        />
                      </div>
                    </NotionListRow>
                  );
                })
              ) : (
                <NotionEmpty className="py-6 text-center">{tabs[selectedIndex]?.empty}</NotionEmpty>
              )}
            </NotionList>
          </TabsContent>
          {(view === "active" || recentOnly) && (
            <NotionCreateRow
              className="gap-x-4 px-3.5 py-2 focus-within:bg-muted"
              inputClassName="px-0 focus-visible:bg-transparent focus-visible:ring-0 focus-visible:border-transparent"
              value={projectName}
              onValueChange={(value) => {
                setProjectName(value);
                setCreateError(null);
              }}
              onCreate={() => createProject.mutate(projectName.trim() || m.project_untitled())}
              placeholder={m.project_create_placeholder()}
              ariaLabel={m.project_create_aria()}
              isPending={createProject.isPending}
              error={createError}
            />
          )}
        </Tabs>
      </section>
      {dialog}
    </main>
  );
}
