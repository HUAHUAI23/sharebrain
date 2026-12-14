import { m } from "@sharebrain/i18n";
import { Button } from "@sharebrain/ui/components/button";
import { Input } from "@sharebrain/ui/components/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogFooter,
} from "@sharebrain/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@sharebrain/ui/components/dropdown-menu";
import { Ellipsis } from "lucide-react";
import { useState } from "react";
import { ApiClientError } from "../../lib/api-client";

type Action = { label: string; run: () => void; danger?: boolean; disabled?: boolean };
export function ActionMenu({ name, items }: { name: string; items: (Action | false | undefined)[] }) {
  const actions = items.filter((item): item is Action => !!item);
  if (!actions.length) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-sm" variant="ghost" aria-label={m.workspace_more() + " · " + name}>
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onCloseAutoFocus={(e) => e.preventDefault()}>
        {actions.map((a) => (
          <DropdownMenuItem
            key={a.label}
            disabled={!!a.disabled}
            onSelect={a.run}
            className={a.danger ? "text-destructive" : ""}
          >
            {a.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type Task = {
  title: string;
  description: string;
  initial?: string;
  confirm?: string;
  detail?: string;
  danger?: boolean;
  submit: (value: string, detail: string) => Promise<unknown>;
};
export function useActionDialog() {
  const [task, setTask] = useState<Task | null>(null);
  return { ask: setTask, dialog: task ? <ActionDialog task={task} close={() => setTask(null)} /> : null };
}
function ActionDialog({ task, close }: { task: Task; close: () => void }) {
  const [value, setValue] = useState(task.initial ?? "");
  const [detail, setDetail] = useState(task.detail ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const needsInput = task.initial !== undefined || task.confirm !== undefined;
  const disabled =
    pending || (needsInput && !value.trim()) || (task.confirm !== undefined && value !== task.confirm);
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !pending) close();
      }}
    >
      <DialogContent className="min-w-0 sm:max-w-sm">
        <DialogTitle className="break-all pr-5">{task.title}</DialogTitle>
        <DialogDescription className="whitespace-pre-line break-words">{task.description}</DialogDescription>
        <form
          className="grid min-w-0 gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (disabled) return;
            setPending(true);
            try {
              await task.submit(value.trim(), detail.trim());
              close();
            } catch (err) {
              setError(err instanceof ApiClientError ? err.message : m.project_action_error());
              setPending(false);
            }
          }}
        >
          {needsInput && (
            <Input
              autoFocus
              aria-label={task.title}
              maxLength={200}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          )}
          {task.detail !== undefined && (
            <Input
              aria-label={m.workspace_description()}
              placeholder={m.workspace_description()}
              maxLength={500}
              value={detail}
              onChange={(e) => setDetail(e.target.value)}
            />
          )}
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={close}>
              {m.common_cancel()}
            </Button>
            <Button type="submit" variant={task.danger ? "destructive" : "default"} disabled={disabled}>
              {task.danger ? task.title : m.common_save()}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
