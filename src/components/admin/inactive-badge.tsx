import { CalendarX } from "lucide-react";
import { inactiveLabel } from "@/lib/event-activity";

/** Яркая пометка «не ходит на мероприятия» — чтобы такого резидента взяли в работу */
export function InactiveBadge({ lastVisit, compact }: { lastVisit: Date | null; compact?: boolean }) {
  const label = inactiveLabel(lastVisit);
  return (
    <span
      title={`${label[0].toUpperCase()}${label.slice(1)} — позовите лично`}
      className="inline-flex items-center gap-1 shrink-0 rounded-full bg-orange-500 px-2 py-0.5 text-[10.5px] font-semibold text-white"
    >
      <CalendarX className="h-3 w-3" />
      {compact ? "не ходит" : "не ходит на мероприятия"}
    </span>
  );
}
