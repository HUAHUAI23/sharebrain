import type { ModuleFieldType } from "@sharebrain/contracts";
import {
  CalendarClock,
  CalendarDays,
  Hash,
  Link2,
  ListChecks,
  SquareCheckBig,
  Type,
  UserRound,
} from "lucide-react";

const fieldIcons = {
  text: Type,
  number: Hash,
  date: CalendarDays,
  datetime: CalendarClock,
  boolean: SquareCheckBig,
  url: Link2,
  select: ListChecks,
  user: UserRound,
};

export function FieldTypeIcon({ type }: { type: ModuleFieldType }) {
  const Icon = fieldIcons[type];
  return <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
}
