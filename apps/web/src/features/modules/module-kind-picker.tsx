// 给项目模块和默认模板提供相同的类型选择方式。
import type { ModuleKind } from "@sharebrain/contracts";
import { m } from "@sharebrain/i18n";
import { NotionSegmentedButton, NotionSegmentedControl } from "@sharebrain/ui/components/notion";
import { BookOpenText, NotebookText } from "lucide-react";

import { getKindLabel, moduleKinds } from "./module-template-utils";

export function ModuleKindPicker({
  value,
  onChange,
  disabled,
}: {
  value: ModuleKind;
  onChange: (kind: ModuleKind) => void;
  disabled: boolean;
}) {
  return (
    <fieldset className="grid min-w-0 gap-2" disabled={disabled}>
      <legend className="mb-2 text-sm">{m.workspace_kind()}</legend>
      <NotionSegmentedControl className="grid grid-cols-2">
        {moduleKinds.map((kind) => (
          <NotionSegmentedButton
            key={kind}
            className="flex min-h-8 items-center justify-center gap-1"
            active={value === kind}
            onClick={() => onChange(kind)}
          >
            {kind === "timeline" ? <NotebookText size={14} /> : <BookOpenText size={14} />}
            {getKindLabel(kind)}
          </NotionSegmentedButton>
        ))}
      </NotionSegmentedControl>
    </fieldset>
  );
}
