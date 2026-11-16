"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Cake, Check, Send } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { RichText } from "@/components/ui/rich-text";
import { notify } from "@/components/ui/feedback";
import { CardLink } from "@/components/admin/pipeline/card-provider";
import { useCanAccess } from "@/components/admin/role-context";
import { useReplyTemplates, markUsed } from "@/components/admin/reply-templates";
import { formatBirthday, whenText, yearsText } from "@/lib/birthday";
import { fillTemplate, BIRTHDAY_TITLE, DEFAULT_TEMPLATES } from "@/lib/reply-templates";
import { isEmptyHtml } from "@/lib/tg-html";
import { cn } from "@/lib/utils";

export interface BirthdayItem {
  id: string; firstName: string; lastName: string | null; username: string | null;
  isStaff: boolean; birthday: string; days: number; age: number | null;
  wroteToday: boolean; reachable: boolean;
}

const fullName = (b: Pick<BirthdayItem, "firstName" | "lastName">) => `${b.firstName} ${b.lastName ?? ""}`.trim();

/**
 * Дни рождения на «Сегодня»: сегодня, завтра и на две недели вперёд.
 * Для клуба это повод написать человеку, который раньше терялся: даты
 * лежали в таблицах, а не в панели. Поздравить можно отсюда же — от бота
 * клуба, с готовым текстом, — или лично в Telegram
 */
export function BirthdaysCard({ items, known, onChanged }: { items: BirthdayItem[]; known: number; onChanged: () => void }) {
  const canAccess = useCanAccess();
  const canWrite = canAccess("/dialogs");
  const [greeting, setGreeting] = useState<BirthdayItem | null>(null);

  if (known === 0) {
    return (
      <div className="surface px-4 py-3.5 flex flex-wrap items-center gap-3">
        <div className="w-9 h-9 rounded-full bg-[#FFF1E8] flex items-center justify-center shrink-0"><Cake className="h-4 w-4 text-[#C2410C]" /></div>
        <p className="flex-1 min-w-[220px] text-[12px] leading-relaxed text-[#3f3f44]">
          <span className="font-semibold text-[#111]">Дни рождения ещё не заполнены.</span> Добавьте дату в карточке резидента
          или загрузите таблицу с колонкой «Дата рождения» (Резиденты → «⋯» → Импорт) — панель напомнит заранее и поможет поздравить.
        </p>
        <Link href="/users" className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#111] hover:underline underline-offset-2">К резидентам <ArrowRight className="h-3 w-3" /></Link>
      </div>
    );
  }
  if (items.length === 0) return null;

  const today = items.filter(b => b.days === 0);

  return (
    <div className="surface overflow-hidden">
      <div className="surface-head">
        <p className="font-heading font-bold text-[13px] text-[#111] flex items-center gap-1.5">
          <Cake className="h-3.5 w-3.5" />Дни рождения
          {today.length > 0 && <span className="ml-1 rounded-full bg-[#C2410C] px-2 py-px text-[10px] font-semibold text-white">сегодня {today.length}</span>}
        </p>
        <span className="text-[10px] text-[#6e6e73] uppercase tracking-wider">2 недели</span>
      </div>
      <div className="divide-y divide-black/[0.05]">
        {items.map(b => {
          const isToday = b.days === 0;
          return (
            <div key={b.id} className={cn("flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5", isToday && "bg-[#FFF7F2]")}>
              <div className={cn("w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0",
                isToday ? "bg-[#C2410C] text-white" : "bg-black/[0.06] text-[#3f3f44]")}>
                {isToday ? "🎂" : `${b.firstName[0] ?? ""}${b.lastName?.[0] ?? ""}`}
              </div>
              <div className="min-w-0 flex-1">
                <CardLink kind="user" id={b.id} className="block text-left text-[13px] font-medium text-[#111] hover:underline underline-offset-2 truncate">
                  {fullName(b)}{b.isStaff && <span className="ml-1.5 text-[11px] font-normal text-[#6e6e73]">сотрудник</span>}
                </CardLink>
                <p className="text-[11px] text-[#545458]">
                  {formatBirthday(b.birthday, false)}{b.age ? ` · исполнится ${yearsText(b.age)}` : ""}
                </p>
              </div>
              <span className={cn("text-[12px] shrink-0", isToday ? "font-semibold text-[#C2410C]" : b.days === 1 ? "font-medium text-[#111]" : "text-[#6e6e73]")}>
                {whenText(b.days)}
              </span>
              {(isToday || b.days === 1) && (
                <div className="flex items-center gap-1.5 shrink-0 w-full sm:w-auto justify-end">
                  {b.wroteToday && <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700"><Check className="h-3 w-3" />написали сегодня</span>}
                  {b.username && (
                    <a href={`https://t.me/${b.username}`} target="_blank" rel="noreferrer"
                      className="rounded-lg px-2.5 py-1 text-[11px] font-medium text-[#3f3f44] bg-black/[0.05] hover:bg-black/[0.09]">Лично в Telegram</a>
                  )}
                  {isToday && canWrite && b.reachable && (
                    <Button size="sm" variant={b.wroteToday ? "outline" : "default"} onClick={() => setGreeting(b)} className="h-7 gap-1 px-2.5 text-[11px]">
                      <Send className="h-3 w-3" />Поздравить от клуба
                    </Button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {greeting && <GreetModal person={greeting} onClose={() => setGreeting(null)} onSent={() => { setGreeting(null); onChanged(); }} />}
    </div>
  );
}

/** Поздравление от бота клуба: готовый текст из шаблона, можно поправить */
function GreetModal({ person, onClose, onSent }: { person: BirthdayItem; onClose: () => void; onSent: () => void }) {
  const { templates, context } = useReplyTemplates();
  const [text, setText] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const template = templates?.find(t => t.title === BIRTHDAY_TITLE);
  // Текст появляется, когда загрузились шаблоны; своё поздравление — если есть, иначе стандартное
  const initial = templates === null ? null
    : fillTemplate(template?.text ?? DEFAULT_TEMPLATES.find(t => t.title === BIRTHDAY_TITLE)!.text, { ...context, firstName: person.firstName, lastName: person.lastName });
  const value = text ?? initial ?? "";

  const send = async () => {
    if (isEmptyHtml(value)) return;
    setSending(true);
    try {
      const open = await fetch("/api/dialogs/open", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: person.id }) });
      if (!open.ok) throw new Error((await open.json().catch(() => ({})))?.error ?? `HTTP ${open.status}`);
      const { id } = await open.json();
      const r = await fetch("/api/dialogs/reply", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dialogId: id, text: value }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.error ?? `HTTP ${r.status}`);
      if (template) markUsed(template.id);
      notify(`Поздравление отправлено: ${fullName(person)}`, "success");
      onSent();
    } catch (e) {
      notify(`Не удалось отправить\n\n${(e as Error).message}`, "error");
    }
    setSending(false);
  };

  return (
    <Modal open onClose={onClose} title={`Поздравить: ${fullName(person)}`}>
      <div className="space-y-3">
        <p className="text-[12px] text-[#545458]">
          Сообщение уйдёт от бота клуба и появится в «Диалогах». Текст можно поправить.
          {!template && <> Свой вариант сохраните шаблоном «{BIRTHDAY_TITLE}» в диалогах — он будет подставляться здесь.</>}
        </p>
        {initial === null ? (
          <div className="h-[140px] rounded-xl bg-black/[0.03] animate-pulse" />
        ) : (
          <RichText value={value} onChange={setText} rows={6} />
        )}
        <div className="flex justify-end gap-2 pt-2 border-t border-black/[0.06]">
          <Button variant="outline" size="sm" onClick={onClose}>Отмена</Button>
          <Button size="sm" onClick={send} disabled={sending || initial === null || isEmptyHtml(value)} className="gap-1.5">
            <Send className="h-3.5 w-3.5" />{sending ? "Отправляем…" : "Отправить"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
