"use client";

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RichText } from "@/components/ui/rich-text";
import { DEFAULT_FOLLOWUP_TEXT, DEFAULT_WAITING_TEXT, FOLLOWUP_BUTTON, WAITING_PEOPLE_LIMIT, MIN_FOLLOWUP_HOURS, MAX_FOLLOWUP_HOURS } from "@/lib/presale-followup";

type Settings = {
  replacePrevious: boolean; peopleCarousel: boolean;
  followupEnabled: boolean; followupHours: number; followupText: string;
  waitingEnabled: boolean; waitingHours: number; waitingText: string; waitingShowPeople: boolean;
};

const ITEMS: Array<{ key: "replacePrevious" | "peopleCarousel"; title: string; hint: string }> = [
  {
    key: "replacePrevious",
    title: "Удалять предыдущий блок",
    hint: "После перехода в чате остаётся только новый блок. Удаляются сообщения знакомства с клубом; ответы человека сохраняются.",
  },
  {
    key: "peopleCarousel",
    title: "Люди клуба — листать стрелками",
    hint: "Показывать по одному человеку с кнопками ← и →. Выключено — бот отправит все карточки подряд.",
  },
];

/**
 * Как бот подаёт воронку: чистить ли чат за собой и как показывать людей.
 * Оформлено как остальные секции страницы — карточка с шапкой и тумблерами
 * панели, а не чекбоксами.
 */
export function PresaleBehavior({ botId }: { botId: string }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/presale/settings?botId=${encodeURIComponent(botId)}`, { signal: controller.signal })
      .then(async r => { if (!r.ok) throw new Error("Не удалось загрузить настройки"); return r.json(); })
      .then(s => { if (!controller.signal.aborted) setSettings(s); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [botId, attempt]);

  async function save(patch: Partial<Settings>): Promise<boolean> {
    if (!settings || busy) return false;
    setBusy(true); setError("");
    try {
      const r = await fetch("/api/presale/settings", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ botId, ...patch }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error ?? "Не удалось сохранить настройку");
      setSettings(data);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка сохранения");
      return false;
    } finally {
      setBusy(false);
    }
  }
  const toggle = (key: keyof Settings, value: boolean) => save({ [key]: value });

  return (
    <section className="surface overflow-hidden">
      <div className="surface-head">
        <p className="font-heading font-bold text-[13px] text-[#1d1d1f]">Сообщения в боте</p>
        <span className="text-[11px] text-[#8e8e93]">
          {!settings && !error ? "Загрузка…" : busy ? "Сохраняем…" : "применяется со следующего шага"}
        </span>
      </div>

      <div className="divide-y divide-black/[0.05]">
        {ITEMS.map(({ key, title, hint }) => (
          <div key={key} className="flex items-start justify-between gap-4 px-4 py-3">
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1d1d1f]">{title}</p>
              <p className="text-[11.5px] text-[#8e8e93] mt-0.5 leading-relaxed">{hint}</p>
            </div>
            <Switch
              checked={settings?.[key] ?? false}
              disabled={!settings || busy}
              onChange={v => toggle(key, v)}
              label={title}
            />
          </div>
        ))}

        <div className="px-4 py-3 space-y-3">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1d1d1f]">Напоминать тем, кто не дошёл до конца</p>
              <p className="text-[11.5px] text-[#8e8e93] mt-0.5 leading-relaxed">
                Человек прошёл несколько экранов и пропал. Через заданное время бот один раз напишет и даст кнопку
                «{FOLLOWUP_BUTTON}» — она возвращает на тот же экран, где он остановился. Тем, кто дошёл до телефона, не пишем.
                Уходит днём по Москве (10:00–20:00).
              </p>
            </div>
            <Switch
              checked={settings?.followupEnabled ?? false}
              disabled={!settings || busy}
              onChange={v => toggle("followupEnabled", v)}
              label="Напоминать тем, кто не дошёл до конца"
            />
          </div>

          {settings?.followupEnabled && (
            <AutoMessageEditor
              // Ключ сбрасывает черновик после сохранения — без эффекта с setState
              key={`f|${settings.followupHours}|${settings.followupText}`}
              hours={settings.followupHours}
              text={settings.followupText}
              defaultText={DEFAULT_FOLLOWUP_TEXT}
              hint={<>Можно, например, пригласить на ближайшее гостевое мероприятие — напоминание тогда становится поводом, а не «вы забыли». Кнопка «{FOLLOWUP_BUTTON}» добавляется под текстом сама.</>}
              busy={busy}
              onSave={(hours, text) => save({ followupHours: hours, followupText: text })}
            />
          )}
        </div>

        <div className="px-4 py-3 space-y-3">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1d1d1f]">Тёплое ожидание после заявки</p>
              <p className="text-[11.5px] text-[#8e8e93] mt-0.5 leading-relaxed">
                Человек оставил телефон, а менеджер ещё не связался. Через заданное время бот один раз напишет сам и покажет
                до {WAITING_PEOPLE_LIMIT} резидентов из блока «Люди» — чтобы интерес не остыл. Как только заявку переведут
                из «новой» дальше, сообщение не отправляется. Уходит с 9:00 до 21:00 по Москве.
              </p>
            </div>
            <Switch
              checked={settings?.waitingEnabled ?? false}
              disabled={!settings || busy}
              onChange={v => toggle("waitingEnabled", v)}
              label="Тёплое ожидание после заявки"
            />
          </div>

          {settings?.waitingEnabled && (
            <>
              <div className="flex items-center justify-between gap-4 rounded-xl border border-black/[0.07] px-3 py-2.5 bg-white/60">
                <p className="text-[12.5px] text-[#1d1d1f]">Показывать карточки резидентов</p>
                <Switch
                  checked={settings.waitingShowPeople}
                  disabled={busy}
                  onChange={v => toggle("waitingShowPeople", v)}
                  label="Показывать карточки резидентов"
                />
              </div>
              <AutoMessageEditor
                key={`w|${settings.waitingHours}|${settings.waitingText}`}
                hours={settings.waitingHours}
                text={settings.waitingText}
                defaultText={DEFAULT_WAITING_TEXT}
                hint={<>Хороший повод — рассказать, как проходит первая встреча, или пригласить на ближайшее гостевое мероприятие. Карточки резидентов уходят отдельными сообщениями после текста.</>}
                busy={busy}
                onSave={(hours, text) => save({ waitingHours: hours, waitingText: text })}
              />
            </>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 px-4 py-2.5 bg-red-50 border-t border-red-100 text-[12px] text-red-600">
          {error}
          {!settings && (
            <button
              type="button"
              onClick={() => { setError(""); setAttempt(n => n + 1); }}
              className="ml-auto inline-flex items-center gap-1 underline"
            >
              <RefreshCw className="h-3 w-3" />Повторить
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * Срок и текст автосообщения. Правки копятся локально и уходят по кнопке —
 * как в редакторе блоков: слать запрос на каждую букву незачем.
 */
function AutoMessageEditor({ hours, text, defaultText, hint, busy, onSave }: {
  hours: number; text: string; defaultText: string; hint: React.ReactNode; busy: boolean;
  onSave: (hours: number, text: string) => Promise<boolean>;
}) {
  const [h, setH] = useState(String(hours));
  const [t, setT] = useState(text);

  const dirty = h !== String(hours) || t !== text;
  const hNum = Number(h);
  const hBad = !Number.isInteger(hNum) || hNum < MIN_FOLLOWUP_HOURS || hNum > MAX_FOLLOWUP_HOURS;

  return (
    <div className="rounded-xl border border-black/[0.07] p-3 space-y-3 bg-white/60">
      <div className="flex items-center gap-2 flex-wrap">
        <label className="text-[12px] text-[#6e6e73]">Написать через</label>
        <Input
          type="number" min={MIN_FOLLOWUP_HOURS} max={MAX_FOLLOWUP_HOURS} value={h}
          onChange={e => setH(e.target.value)} className="w-20 h-8 text-[13px]"
        />
        <span className="text-[12px] text-[#6e6e73]">
          {hNum === 24 ? "часа (сутки)" : hNum % 24 === 0 && hNum > 0 ? `часов (${hNum / 24} дн.)` : "часов"} тишины
        </span>
      </div>

      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label className="text-[12px] font-medium text-[#6e6e73]">Текст сообщения</label>
          {t.trim() && (
            <button type="button" className="text-[11.5px] text-[#8e8e93] hover:text-[#111] hover:underline"
              onClick={() => setT("")}>Вернуть стандартный</button>
          )}
        </div>
        <RichText value={t} onChange={setT} rows={5} placeholder={defaultText} />
        <p className="text-[11.5px] text-[#8e8e93] mt-1.5 leading-relaxed">
          Пусто — уйдёт стандартный текст (он показан подсказкой). <code className="text-[11px] bg-black/[0.05] rounded px-1">{"{имя}"}</code> заменится на имя человека. {hint}
        </p>
      </div>

      {dirty && (
        <div className="flex items-center justify-end gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => { setH(String(hours)); setT(text); }}>Отменить</Button>
          <Button size="sm" disabled={busy || hBad} onClick={() => onSave(hNum, t)}>
            {busy ? "Сохраняем…" : "Сохранить"}
          </Button>
        </div>
      )}
    </div>
  );
}
