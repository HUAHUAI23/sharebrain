// 默认模块使用单色图标，类型由模块原型决定。
import type { ModuleTemplate } from "@sharebrain/contracts";
import { Files, LibraryBig, NotebookText, PanelsTopLeft } from "lucide-react";

export function getModuleTemplateIcon(template: Pick<ModuleTemplate, "key" | "kind">) {
  if (template.key === "project-background") return PanelsTopLeft;
  if (template.key === "knowledge-base") return LibraryBig;
  return template.kind === "timeline" ? NotebookText : Files;
}
