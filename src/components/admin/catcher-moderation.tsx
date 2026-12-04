"use client";

import { useState } from "react";
import { AlertTriangle, Check, Pin, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ask, notify } from "@/components/ui/feedback";

/**
 * Порядок в чате: чистка рекламы, стоп-слова, правила. Настраивается отдельно
 * для каждого чата ловца и по умолчанию выключено — бот в группе ничего не
 * делает, пока здесь не поставят галочку
 */

export interface ModerationChat {
  chatId: string; title: string; isAdmin: boolean; isActive: boolean;
  moderate: boolean; stopWords: string; rules: string; rulesOnJoin: boolean; notifyIncidents: boolean;
  incidentsWeek: number;
}

export interface Incident {
  id: string; chatId: string; chatTitle: string; userId: string; userName: string;
  kind: string; action: string; text: string; reason: string; createdAt: string;
}

const KIND: Record<string, string> = { ads: "реклама", stopword: "стоп-слово", link: "ссылка" };
const ACTION: Record<string, { label: string; tone: string }> = {
  deleted: { label: "удалено", tone: "text-emerald-700 bg-emerald-50" },
  failed: { label: "нет прав удалить", tone: "text-red-700 bg-red-50" },
  kept: { label: "оставлено", tone: "text-[#6e6e73] bg-black/[0.04]" },
};

async function patch(botId: string, chatId: string, data: Record<string, unknown>): Promise<boolean> {
  const r = await fetch(`/api/bots/${botId}/chats`, {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chatId, ...data }),
  });
  if (!r.ok) {
    notify((await r.json().catch(() => ({}))).error || "Не удалось сохранить", "error");
    return false;
  }
  return true;
}

export function ChatModeration({ botId, chat, onSaved }: { botId: string; chat: ModerationChat; onSaved: () => void }) {
  const [stopWords, setStopWords] = useState(chat.stopWords);
  const [rules, setRules] = useState(chat.rules);
  const [busy, setBusy] = useState<"" | "save" | "publish">("");
  const textDirty = stopWords !== chat.stopWords || rules.trim() !== chat.rules;

  const toggle = async (field: "moderate" | "rulesOnJoin" | "notifyIncidents") => {
    if (field === "moderate" && !chat.moderate && !chat.isAdmin) {
      const ok = await ask(
        `Включить чистку в «${chat.title}»? Бот здесь не админ — удалять сообщения он не сможет, только сообщит менеджеру. ` +
        `Дайте ему право «Удаление сообщений» в настройках администраторов чата.`,
        { confirm: "Включить" },
      );
      if (!ok) return;
    }
    if (await patch(botId, chat.chatId, { [field]: !chat[field] })) onSaved();
  };

  const saveText = async () => {
    setBusy("save");
    const ok = await patch(botId, chat.chatId, { stopWords, rules });
    setBusy("");
    if (ok) { notify("Сохранено", "success"); onSaved(); }
  };

  const publish = async () => {
    if (!(await ask(`Опубликовать правила в «${chat.title}»? Бот отправит их в чат и закрепит без звука.`, { confirm: "Опубликовать" }))) return;
    setBusy("publish");
    const r = await fetch(`/api/bots/${botId}/chats`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "publish_rules", chatId: chat.chatId, pin: true }),
    });
    setBusy("");
    const res = await r.json().catch(() => ({}));
    if (!r.ok) { notify(res.error || "Не удалось опубликовать", "error"); return; }
    notify(res.warning || "Правила опубликованы и закреплены", res.warning ? "error" : "success");
  };

  const box = (checked: boolean, field: "moderate" | "rulesOnJoin" | "notifyIncidents", label: string, hint: string, disabled = false) => (
    <label className={`flex items-start gap-2 text-[12px] ${disabled ? "opacity-50" : "cursor-pointer"}`}>
      <input type="checkbox" className="mt-0.5" checked={checked} disabled={disabled || !chat.isActive} onChange={() => toggle(field)} />
      <span><span className="font-medium text-[#1d1d1f]">{label}</span><span className="block text-[#6e6e73]">{hint}</span></span>
    </label>
  );

  return (
    <div className="space-y-3 rounded-xl bg-black/[0.02] border border-black/[0.05] p-3">
      {chat.moderate && !chat.isAdmin && (
        <p className="flex items-start gap-1.5 text-[12px] text-amber-800">
          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          Бот не админ — удалять не сможет. Сделайте его админом с правом «Удаление сообщений».
        </p>
      )}
      <div className="grid gap-2.5 sm:grid-cols-2">
        {box(chat.moderate, "moderate", "Удалять рекламу",
          "Ссылки, каналы, телефоны и «простыни» проверяет ИИ. Админов, сотрудников и резидентов клуба не трогает")}
        {box(chat.notifyIncidents, "notifyIncidents", "Сообщать менеджеру",
          "О первом нарушении человека за сутки и о повторном — с кнопкой «Заблокировать»", !chat.moderate)}
        {box(chat.rulesOnJoin, "rulesOnJoin", "Правила новичкам",
          "Одно приветствие с правилами на всех вступивших; прошлое бот удаляет", !chat.rules.trim())}
      </div>

      <div>
        <label className="text-[11px] font-medium text-[#636366] mb-1 block">Стоп-слова — удаляются сразу, без ИИ</label>
        <Textarea rows={2} value={stopWords} onChange={e => setStopWords(e.target.value)} disabled={!chat.isActive}
          placeholder="казино, ставки, заработок в телеграм, крипт*" className="text-[13px]" />
        <p className="mt-1 text-[11px] text-[#86868b]">Через запятую. Слово ищется целиком; звёздочка — любое окончание: «крипт*» поймает «крипта», «криптовалюта».</p>
      </div>

      <div>
        <label className="text-[11px] font-medium text-[#636366] mb-1 block">Правила чата — по команде /rules и новичкам</label>
        <Textarea rows={5} value={rules} onChange={e => setRules(e.target.value)} disabled={!chat.isActive} maxLength={3500}
          placeholder={"1. Без рекламы и продаж — для этого есть рубрика по пятницам.\n2. Уважаем друг друга.\n3. Вопросы по клубу — менеджеру."}
          className="text-[13px]" />
      </div>

      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={saveText} disabled={!textDirty || !!busy || !chat.isActive}>
          <Check className="h-3.5 w-3.5 mr-1" />{busy === "save" ? "Сохраняю…" : "Сохранить слова и правила"}
        </Button>
        <Button size="sm" variant="outline" onClick={publish} disabled={!chat.rules.trim() || textDirty || !!busy || !chat.isActive}
          title={textDirty ? "Сначала сохраните правила" : undefined}>
          <Pin className="h-3.5 w-3.5 mr-1" />{busy === "publish" ? "Публикую…" : "Опубликовать и закрепить"}
        </Button>
      </div>
    </div>
  );
}

/** Что бот удалил: последние случаи по всем чатам этого ловца */
export function CatcherIncidents({ incidents }: { incidents: Incident[] }) {
  const [all, setAll] = useState(false);
  if (!incidents.length) return null;
  const shown = all ? incidents : incidents.slice(0, 8);
  return (
    <div>
      <p className="flex items-center gap-1.5 text-[12px] font-medium text-[#3f3f44] mb-1.5">
        <ShieldCheck className="h-3.5 w-3.5" />Последние удаления
      </p>
      <div className="divide-y divide-black/[0.05] rounded-xl border border-black/[0.06]">
        {shown.map(i => {
          const a = ACTION[i.action] ?? ACTION.kept;
          return (
            <div key={i.id} className="px-3 py-2 text-[12px]">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-medium text-[#1d1d1f]">{i.userName || i.userId}</span>
                <span className="text-[#86868b]">в «{i.chatTitle}»</span>
                <span className={`rounded px-1.5 py-0.5 text-[11px] ${a.tone}`}>{a.label}</span>
                <span className="text-[#86868b]">{KIND[i.kind] ?? i.kind}{i.reason ? ` — ${i.reason}` : ""}</span>
                <span className="ml-auto text-[11px] text-[#a1a1a6]">
                  {new Date(i.createdAt).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" })}
                </span>
              </div>
              {i.text && <p className="mt-0.5 text-[#6e6e73] line-clamp-2 break-words">{i.text}</p>}
            </div>
          );
        })}
      </div>
      {incidents.length > 8 && (
        <button type="button" onClick={() => setAll(!all)} className="mt-1.5 text-[12px] text-[#6e6e73] hover:text-[#1d1d1f]">
          {all ? "Свернуть" : `Показать все (${incidents.length})`}
        </button>
      )}
    </div>
  );
}
