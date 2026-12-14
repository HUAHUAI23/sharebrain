import { ActionMenu, useActionDialog } from "../workspace/actions";
import { Input } from "@sharebrain/ui/components/input";
import { m } from "@sharebrain/i18n";
import { NotionCreateRow } from "@sharebrain/ui/components/notion-create-row";
import {
  NotionEmpty,
  NotionIcon,
  NotionList,
  NotionListRow,
  NotionSectionHeading,
  NotionText,
} from "@sharebrain/ui/components/notion";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock3, FileText, Search } from "lucide-react";
import { useState } from "react";

import { ApiClientError } from "../../lib/api-client";
import { apiRequest, queryKeys } from "../../lib/api-client";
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

export function HomeView({ onNavigate }: HomeViewProps) {
  const { ask, dialog } = useActionDialog();
  const [projectName, setProjectName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"active" | "archived" | "trash">("active");
  const [actionError, setActionError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const recents = useQuery({
    queryKey: queryKeys.recents,
    queryFn: () => apiRequest<RecentsResponse>("/api/me/recents"),
  });
  const projects = useQuery({
    queryKey: [...queryKeys.projects, status],
    queryFn: () => apiRequest<ProjectsResponse>(`/api/projects?status=${status}`),
  });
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

  const recentItems = recents.data?.items ?? [];
  const projectItems = projects.data?.items ?? [];
  const visibleProjects = projectItems;
  const [recentOnly, setRecentOnly] = useState(false);
  const listed = recentOnly
    ? recentItems.flatMap((r) => visibleProjects.filter((p) => p.id === r.id))
    : visibleProjects;
  return (
    <main className="home-shell">
      <header className="home-topbar">
        <AccountMenu />
      </header>

      <section className="home-center">
        <div className="home-search">
          <Search size={18} />
          <Input
            className="h-9.5 border-0 bg-transparent p-0 shadow-none hover:bg-transparent focus-visible:border-transparent focus-visible:bg-transparent focus-visible:ring-0"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label={m.home_search_aria()}
            placeholder={m.home_search_placeholder()}
          />
        </div>

        {search.trim().length > 0 && (
          <div className="search-popover">
            {(searchResults.data?.items ?? []).length > 0 ? (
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

        <section className="home-section">
          <NotionSectionHeading>
            <Clock3 size={15} />
            <h2>{m.workspace_all()}</h2>
          </NotionSectionHeading>
          <div className="mb-2 flex flex-wrap gap-1" role="tablist" aria-label={m.project_status_active()}>
            <button
              role="tab"
              aria-selected={recentOnly}
              className={`rounded-md px-2 py-1 text-xs ${recentOnly ? "bg-accent" : "text-muted-foreground"}`}
              onClick={() => {
                setStatus("active");
                setRecentOnly(true);
              }}
            >
              {m.home_recent_projects()}
            </button>
            {(["active", "archived", "trash"] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={!recentOnly && status === value}
                className={`rounded-md px-2.5 py-1 text-xs ${!recentOnly && status === value ? "bg-accent font-medium" : "text-muted-foreground hover:bg-accent/60"}`}
                onClick={() => {
                  setRecentOnly(false);
                  setStatus(value);
                }}
              >
                {value === "active"
                  ? m.project_status_active()
                  : value === "archived"
                    ? m.project_status_archived()
                    : m.project_status_trash()}
              </button>
            ))}
          </div>
          {actionError ? (
            <p role="alert" className="mb-2 text-xs text-destructive">
              {actionError}
            </p>
          ) : null}
          <NotionList>
            {listed.length > 0 ? (
              listed.map((project) => (
                <NotionListRow asChild className="grid-cols-[minmax(0,1fr)_auto] px-1 py-1" key={project.id}>
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1">
                    <button
                      type="button"
                      className="grid min-w-0 grid-cols-[28px_minmax(0,1fr)] items-center gap-2 rounded-md px-1 py-1.5 text-left hover:bg-accent"
                      onClick={() => onNavigate({ type: "project", projectId: project.id })}
                    >
                      <NotionIcon>{project.name.slice(0, 1).toUpperCase()}</NotionIcon>
                      <NotionText
                        title={project.name}
                        description={project.description ?? m.home_default_project_description()}
                      />
                    </button>
                    <ActionMenu
                      name={project.name}
                      items={[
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
                              submit: () => projectAction.mutateAsync({ projectId: project.id, action: "delete" }),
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
              ))
            ) : (
              <NotionEmpty>{m.home_no_projects()}</NotionEmpty>
            )}
          </NotionList>
        </section>

        <NotionCreateRow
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
      </section>
      {dialog}
    </main>
  );
}
