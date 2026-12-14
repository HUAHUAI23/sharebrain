import type { ProjectModule } from "@sharebrain/contracts";

import type { WorkspaceView } from "../workspace/workspace-types";

export type ModuleViewProps = {
  projectId: string;
  moduleId: string;
  module?: ProjectModule;
  readOnly?: boolean;
  onNavigate: (view: WorkspaceView) => void;
};
