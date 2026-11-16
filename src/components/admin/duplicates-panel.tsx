"use client";

import { useState } from "react";
import { AlertTriangle, Check, Send } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { notify, ask } from "@/components/ui/feedback";

/** Как отдаёт /api/users/duplicates (lib/duplicates.ts) */
export interface DupCardView {
  id: string; firstName: string; lastName: string | null;
  telegramId: string | null; username: string | null; phone: string | null;
  source: string; isStaff: boolean; isDuplicate: boolean;
  createdAt: string; lastActivity: string | null;
  filled: number; registrations: number; payments: number; paidUntil: string | null;
}

export interface DupGroupView {
  cards: DupCardView[];
  keepId: string;
  keepWhy: string;
  sure: boolean;
  matchedBy: Array<"username" | "phone" | "name">;
}

const SOURCE: Record<string, string> = {
  excel: "из таблицы", manual: "вручную", invite: "по приглашению", sales: "из продаж",
  bot_start: "из бота", bot_request: "из бота", bot_group: "из чата",
};

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" }) : null);
const fullName = (c: DupCardView) => `${c.firstName} ${c.lastName ?? ""}`.trim();

function matchLabel(g: DupGroupView) {
  if (g.matchedBy.includes("username")) return "Совпал @username — это один человек";
  if (g.matchedBy.includes("phone")) return "Совпал телефон — это один человек";
  return "Совпало только имя — проверьте, что это один человек";
}

/**
 * Возможные дубли карточек. Какую оставить, система предлагает сама: с
 * Telegram, потом с более поздней активностью, потом заполненную полнее.
 * Предложение можно поменять кнопкой «Оставить эту».
 */
export function DuplicatesPanel({ groups, onChanged }: { groups: DupGroupView[]; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState("");

  const mergeOne = async (keepId: string, deleteId: string): Promise<string | null> => {
    const res = await fetch("/api/users/duplicates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keepId, deleteId }),
    });
    if (res.ok) return null;
    try { return (await res.json()).error ?? `HTTP ${res.status}`; } catch { return `HTTP ${res.status}`; }
  };

  /** Сливает группу в выбранную карточку. Ошибку возвращает текстом */
  const mergeGroup = async (g: DupGroupView, keepId: string): Promise<string | null> => {
    for (const other of g.cards.filter(c => c.id !== keepId)) {
      const err = await mergeOne(keepId, other.id);
      if (err) return `${fullName(other)}: ${err}`;
    }
    return null;
  };

  const confirmText = (g: DupGroupView, keepId: string) => {
    const keep = g.cards.find(c => c.id === keepId)!;
    const others = g.cards.filter(c => c.id !== keepId);
    const tg = (c: DupCardView) => (c.telegramId ? `Telegram ${c.telegramId}` : "без Telegram");
    return (
      `Останется: ${fullName(keep)}, ${tg(keep)}\n\n` +
      `Будет удалено:\n${others.map(c => `• ${fullName(c)}, ${tg(c)}, ${SOURCE[c.source] ?? c.source}`).join("\n")}\n\n` +
      `История удаляемых (диалоги, записи, оплаты, задачи, группы, документы) перейдёт к оставшейся. ` +
      `Пустые поля оставшейся — телефон, оплата, ИНН и др. — дополнятся из удаляемых. Продолжить?`
    );
  };

  const mergeSingle = async (g: DupGroupView, keepId: string) => {
    if (!await ask(confirmText(g, keepId))) return;
    setBusy(keepId);
    const err = await mergeGroup(g, keepId);
    setBusy(null);
    if (err) notify(`Не удалось объединить\n\n${err}`);
    onChanged();
  };

  const sure = groups.filter(g => g.sure);

  const mergeAllSure = async () => {
    const list = sure.map(g => {
      const keep = g.cards.find(c => c.id === g.keepId)!;
      return `• ${fullName(keep)}${keep.username ? ` @${keep.username}` : ""} — оставим ${keep.telegramId ? "с Telegram" : "основную"}, удалим ${g.cards.length - 1}`;
    }).join("\n");
    if (!await ask(
      `Объединить ${sure.length} ${plural(sure.length)}, где совпал @username или телефон?\n\n${list}\n\n` +
      `В каждой останется предложенная карточка, история и пустые поля перейдут к ней. Отменить нельзя.`
    )) return;
    setBusy("all");
    const errors: string[] = [];
    for (let i = 0; i < sure.length; i++) {
      setProgress(`${i + 1} из ${sure.length}`);
      const err = await mergeGroup(sure[i], sure[i].keepId);
      if (err) errors.push(err);
    }
    setBusy(null); setProgress("");
    if (errors.length) notify(`Объединено ${sure.length - errors.length} из ${sure.length}.\n\nНе вышло:\n${errors.join("\n")}`);
    onChanged();
  };

  if (groups.length === 0) return null;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-1.5">
        <AlertTriangle className="h-4 w-4 text-amber-500" />
        <p className="font-semibold text-[13px] text-[#111]">Возможные дубли ({groups.length})</p>
        {sure.length > 0 && (
          <button
            onClick={mergeAllSure}
            disabled={!!busy}
            className="ml-auto text-[12px] font-medium text-white bg-[#111] hover:bg-black/80 px-3 py-1.5 rounded-xl transition-colors disabled:opacity-50"
          >
            {busy === "all" ? `Объединяю… ${progress}` : `Объединить уверенные (${sure.length})`}
          </button>
        )}
      </div>
      <p className="text-[12px] text-[#636366] mb-3 max-w-[720px]">
        Оставляем карточку с Telegram — по нему бот узнаёт человека. Если Telegram у обеих нет или есть у обеих —
        ту, где активность позже, потом ту, что заполнена полнее. Телефон, оплата и ИНН из удаляемой не теряются: пустое у оставшейся дополнится.
      </p>

      <div className="space-y-2">
        {groups.map(g => (
          <div key={g.cards.map(c => c.id).join()} className={`rounded-2xl p-3.5 border ${g.sure ? "bg-white border-black/[0.08]" : "bg-amber-50/70 border-amber-100"}`}>
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <p className={`text-[12px] font-medium ${g.sure ? "text-[#3f3f44]" : "text-amber-700"}`}>{matchLabel(g)}</p>
              <button
                onClick={() => mergeSingle(g, g.keepId)}
                disabled={!!busy}
                className="ml-auto text-[12px] font-medium text-[#111] border border-black/15 hover:bg-black/[0.04] px-2.5 py-1 rounded-xl transition-colors disabled:opacity-50"
              >
                {busy === g.keepId ? "Объединяю…" : "Объединить"}
              </button>
            </div>
            <div className="space-y-1.5">
              {g.cards.map(c => {
                const keep = c.id === g.keepId;
                return (
                  <div key={c.id} className={`flex items-start gap-3 rounded-xl px-3 py-2 ${keep ? "bg-emerald-50 ring-1 ring-emerald-200" : "bg-black/[0.025]"}`}>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <a href={`/users/${c.id}`} target="_blank" rel="noreferrer" className="text-[13px] font-medium text-[#111] hover:underline">
                          {fullName(c)}
                        </a>
                        {keep && <Badge variant="success"><Check className="h-3 w-3 mr-0.5 inline" />оставим</Badge>}
                        {c.isStaff && <Badge variant="secondary">сотрудник</Badge>}
                        <span className="text-[11px] text-[#6e6e73]">{SOURCE[c.source] ?? c.source}</span>
                      </div>
                      <p className="text-[11px] text-[#4a4a4f] mt-0.5 flex flex-wrap gap-x-2.5 gap-y-0.5">
                        <span className={c.telegramId ? "text-emerald-700" : "text-[#86868b]"}>
                          <Send className="h-3 w-3 inline mr-0.5 -mt-0.5" />{c.telegramId ? `Telegram ${c.telegramId}` : "без Telegram"}
                        </span>
                        {c.username && <span>@{c.username}</span>}
                        <span>{c.phone ? "телефон есть" : "без телефона"}</span>
                        <span>{c.lastActivity ? `активность ${day(c.lastActivity)}` : "активности нет"}</span>
                        <span>заполнено полей: {c.filled}</span>
                        {(c.registrations > 0 || c.payments > 0) && <span>записей {c.registrations} · оплат {c.payments}</span>}
                        {c.paidUntil && <span>оплачено до {day(c.paidUntil)}</span>}
                      </p>
                      {keep && <p className="text-[11px] text-emerald-700 mt-0.5">Почему её: {g.keepWhy}</p>}
                    </div>
                    {!keep && (
                      <button
                        onClick={() => mergeSingle(g, c.id)}
                        disabled={!!busy}
                        title="Оставить эту карточку вместо предложенной"
                        className="shrink-0 text-[11px] text-[#4a4a4f] hover:text-[#111] underline-offset-2 hover:underline disabled:opacity-50"
                      >
                        {busy === c.id ? "Объединяю…" : "Оставить эту"}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function plural(n: number) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return "группу";
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return "группы";
  return "групп";
}
