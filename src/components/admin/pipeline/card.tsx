"use client";

import { Calendar, FileText, ShieldCheck, ShieldAlert, ListChecks, Clock, Users, MoreHorizontal, PanelRightOpen, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { useCards } from "./card-provider";
import { type BoardCard, ago, fmtDateTime, fmtDate, initials, useNow } from "./types";

/**
 * Карточка на доске. Показывает ровно то, что важно на текущей стадии:
 * на встрече — дату, на верификации — вердикт, на оплате — что ушло,
 * во внедрении — сколько шагов открыто, у активных — когда кончается членство.
 */
export function PipelineCard({
  card, onPointerDown, dragging,
}: {
  card: BoardCard;
  /** Нажатие: без движения — открыть, с движением — перетащить (решает доска) */
  onPointerDown: (e: React.PointerEvent) => void;
  dragging: boolean;
}) {
  const now = useNow();
  const { openCard, requestDelete } = useCards();
  const overdue = card.tasks?.nextDue && new Date(card.tasks.nextDue).getTime() < now;

  return (
    <div
      onPointerDown={e => {
        // Меню «⋯» живёт в портале, но React доносит его события сюда —
        // без проверки нажатие на пункт меню начинало бы перетаскивание
        if (!(e.currentTarget as HTMLElement).contains(e.target as Node)) return;
        onPointerDown(e);
      }}
      style={{ touchAction: "none" }}
      className={cn(
        "group surface p-2.5 cursor-grab active:cursor-grabbing select-none transition-all",
        "hover:shadow-[0_2px_12px_rgba(0,0,0,0.08)] hover:-translate-y-px",
        dragging && "opacity-40"
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-[13px] font-medium text-[#111] leading-tight truncate">{card.name}</p>
        <div className="flex items-center gap-1 shrink-0">
          {card.assignee && (
            <span title={card.assignee.name} className="w-5 h-5 rounded-full bg-[#111] text-white text-[9px] font-semibold flex items-center justify-center">
              {initials(card.assignee.name)}
            </span>
          )}
          <span onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
            <Menu trigger={
              <button type="button" aria-label="Действия с карточкой" title="Действия"
                className="w-5 h-5 rounded-md flex items-center justify-center text-[#6e6e73] hover:bg-black/[0.06] hover:text-[#111] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100">
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
            }>
              <MenuItem icon={PanelRightOpen} onSelect={() => openCard(card.kind, card.id)}>Открыть</MenuItem>
              <MenuSeparator />
              <MenuItem icon={Trash2} danger onSelect={() => requestDelete(card)}
                hint={card.kind === "lead" ? "Лишняя или тестовая заявка" : "Пустую карточку — удалить, с историей — убрать с доски"}>
                {card.kind === "lead" ? "Удалить заявку…" : "Удалить…"}
              </MenuItem>
            </Menu>
          </span>
        </div>
      </div>

      <div className="mt-1 flex flex-wrap gap-1">
        {card.tariff && <Chip>{card.tariff.title}</Chip>}
        {(card.groups ?? (card.group ? [card.group] : [])).map(g => <Chip key={g.id} icon={<Users className="h-2.5 w-2.5" />}>{g.name}</Chip>)}
        {card.kind === "user" && card.bizField && <Chip muted>{card.bizField}</Chip>}
        {card.kind === "lead" && card.city === "other" && <Chip muted>другой город</Chip>}
      </div>

      <StageFacts card={card} now={now} />

      <div className="mt-1.5 flex items-center justify-between text-[10.5px] text-[#86868b]">
        <span className="flex items-center gap-1"><Clock className="h-2.5 w-2.5" />{ago(card.stageChangedAt)}</span>
        {card.tasks && card.tasks.open > 0 && (
          <span className={cn("flex items-center gap-1", overdue ? "text-red-600" : "text-[#636366]")}>
            <ListChecks className="h-3 w-3" />{card.tasks.open}
          </span>
        )}
      </div>
    </div>
  );
}

function Chip({ children, icon, muted }: { children: React.ReactNode; icon?: React.ReactNode; muted?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-1.5 py-px text-[10px] max-w-full truncate", muted ? "bg-black/[0.03] text-[#6e6e73]" : "bg-black/[0.05] text-[#4a4a4f]")}>
      {icon}{children}
    </span>
  );
}

function StageFacts({ card, now }: { card: BoardCard; now: number }) {
  const line = (icon: React.ReactNode, text: string, tone = "text-[#545458]") => (
    <p className={cn("mt-1.5 flex items-center gap-1 text-[11px]", tone)}>{icon}<span className="truncate">{text}</span></p>
  );

  if (card.kind === "lead") {
    switch (card.column) {
      case "meeting":
        return card.meetingAt
          ? line(<Calendar className="h-3 w-3" />, fmtDateTime(card.meetingAt), new Date(card.meetingAt).getTime() < now ? "text-[#6e6e73]" : "text-violet-700")
          : line(<Calendar className="h-3 w-3" />, "дата не назначена", "text-amber-700");
      case "verification":
        if (card.verified === "ok") return line(<ShieldCheck className="h-3 w-3" />, "проверен: ок", "text-emerald-700");
        if (card.verified === "not_ok") return line(<ShieldAlert className="h-3 w-3" />, "не прошёл проверку", "text-red-600");
        return line(<ShieldAlert className="h-3 w-3" />, "ждёт проверки", "text-amber-700");
      case "contract": {
        const parts = [card.contractSentAt ? "договор ✓" : "договор —", card.invoiceSentAt ? "счёт ✓" : "счёт —"];
        return line(<FileText className="h-3 w-3" />, parts.join(" · "), card.contractSentAt && card.invoiceSentAt ? "text-emerald-700" : "text-[#545458]");
      }
      case "payment":
        if (card.stage === "proof_sent") return line(<FileText className="h-3 w-3" />, "чек прислан — проверить", "text-violet-700");
        return line(<Clock className="h-3 w-3" />, card.invoiceSentAt ? `счёт ушёл ${fmtDate(card.invoiceSentAt)}` : "ждём оплату");
      case "rejected":
        return card.rejectReason ? line(<span />, card.rejectReason, "text-[#6e6e73]") : null;
      default:
        return card.request ? line(<span />, requestLabel(card.request), "text-[#6e6e73]") : null;
    }
  }

  switch (card.column) {
    case "onboarding": {
      if (!card.onboardingUntil) return null;
      const left = Math.ceil((new Date(card.onboardingUntil).getTime() - now) / 86_400_000);
      return line(<Clock className="h-3 w-3" />, left > 0 ? `внедрение ещё ${left} дн.` : "внедрение завершено", left > 0 ? "text-teal-700" : "text-emerald-700");
    }
    case "expiring": {
      const d = card.daysLeft ?? 0;
      return line(<Clock className="h-3 w-3" />, d < 0 ? `просрочено ${Math.abs(d)} дн.` : d === 0 ? "истекает сегодня" : `истекает через ${d} дн.`, "text-red-600");
    }
    case "active":
      return card.paidUntil ? line(<Clock className="h-3 w-3" />, `до ${fmtDate(card.paidUntil)}`) : line(<Clock className="h-3 w-3" />, "срок не заведён", "text-[#86868b]");
    case "left":
      return card.leftReason ? line(<span />, card.leftReason, "text-[#6e6e73]") : null;
  }
  return null;
}

function requestLabel(key: string): string {
  return ({ decisions: "решения", ceiling: "потолок", people: "люди", focus: "фокус" } as Record<string, string>)[key] ?? key;
}
