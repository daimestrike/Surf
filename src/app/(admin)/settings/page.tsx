"use client";

import { useCallback, useEffect, useState } from "react";
import { BotVideoActions } from "@/components/admin/video-notes";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Check, Bot, Bell, Cpu, Key, AlertTriangle, Database, Download, Send, LayoutGrid, Eye, EyeOff, ChevronUp, ChevronDown, Plus, Power, Trash2, Boxes, Coffee } from "lucide-react";

interface MenuItem {
  key: string;
  label: string;
  enabled: boolean;
}

type ModuleKey = "club" | "sales";

interface BotItem {
  id: string;
  username: string;
  displayName: string;
  enabled: boolean;
  modules: ModuleKey[];
  isPrimary: boolean;
  managerTelegramId: string;
  aiModel: string;
  aiPromptExtra: string;
  coffeePrompt: string;
  menu: MenuItem[];
  joinCode: string;
  botToken: string;      // маска, целиком токен наружу не отдаётся
  botTokenSet: boolean;
  botTokenSource: "panel" | "env" | "none";
  notifyOkAt?: string | null;
  notifyError?: string;
  notifyErrorAt?: string | null;
}

const MODULE_LABEL: Record<ModuleKey, string> = {
  club: "Клуб",
  sales: "Продажи",
};

const MODULE_HINT: Record<ModuleKey, string> = {
  club: "Мероприятия, база знаний, Квантум Кофе, фотоальбомы, диалог с менеджером. Отвечает только резидентам из базы.",
  sales: "Тарифы, заявки и чеки от людей вне клуба. Оплативший становится резидентом и получает ссылку в клубного бота.",
};

const MENU_HINT: Record<string, string> = {
  events: "Список ближайших мероприятий с записью",
  coffee: "Заявка на Квантум Кофе — уведомление уходит менеджеру",
  photos: "Фотоотчёты с прошедших мероприятий",
  knowledge: "База знаний по разделам",
  manager: "Запрос на связь с менеджером — диалог помечается как ждущий ответа",
};

function Section({ icon: Icon, title, children }: { icon: React.ElementType; title: string; children: React.ReactNode }) {
  return (
    <div className="surface overflow-hidden">
      <div className="flex items-center gap-2.5 px-5 py-4 border-b border-black/[0.04]">
        <div className="w-7 h-7 rounded-lg bg-black/5 flex items-center justify-center">
          <Icon className="h-3.5 w-3.5 text-[#555]" />
        </div>
        <h2 className="font-semibold text-[14px] text-[#111]">{title}</h2>
      </div>
      <div className="p-5 space-y-4">{children}</div>
    </div>
  );
}

/** Разбивает кнопки по рядам — так же, как их раскладывает бот */
function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function InfoBox({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-black/[0.03] border border-black/[0.06] rounded-xl px-4 py-3 text-[12px] text-[#666] leading-relaxed">
      {children}
    </div>
  );
}

export default function SettingsPage() {
  const [backupLoading, setBackupLoading] = useState<"download" | "telegram" | null>(null);
  const [backupMsg, setBackupMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [dbPath, setDbPath] = useState("");

  const [bots, setBots] = useState<BotItem[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [settings, setSettings] = useState<BotItem | null>(null);
  const [form, setForm] = useState<BotItem | null>(null);

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [newToken, setNewToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [tokenBusy, setTokenBusy] = useState(false);
  const [tokenMsg, setTokenMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Добавление бота
  const [adding, setAdding] = useState(false);
  const [addToken, setAddToken] = useState("");
  const [addModules, setAddModules] = useState<ModuleKey[]>(["sales"]);
  const [addBusy, setAddBusy] = useState(false);
  const [addMsg, setAddMsg] = useState<{ ok: boolean; text: string } | null>(null);

  /**
   * Введён не тот ID, что сохранён. Тогда «Отправить тестовое» проверит введённый,
   * а настоящие уведомления продолжат идти на сохранённый — об этом надо предупредить.
   */
  const managerUnsaved = !!form && !!settings && form.managerTelegramId !== settings.managerTelegramId;

  const reasonOf = async (res: Response): Promise<string> => {
    try {
      const data = await res.json();
      if (data?.error) return data.error;
    } catch { /* тело не JSON */ }
    return `HTTP ${res.status}`;
  };

  const loadBots = useCallback(async (preferId?: string) => {
    const res = await fetch("/api/bots");
    if (!res.ok) { setLoadError(`Не удалось загрузить ботов: ${await reasonOf(res)}`); return; }
    const list: BotItem[] = await res.json();
    setBots(list);

    const pick = list.find(b => b.id === preferId) ?? list.find(b => b.id === selectedId) ?? list[0];
    if (pick) {
      setSelectedId(pick.id);
      setSettings(pick);
      setForm(pick);
    }
  }, [selectedId]);

  useEffect(() => {
    loadBots();
    fetch("/api/settings/bot")
      .then(async r => {
        if (!r.ok) { setLoadError(`Не удалось загрузить настройки: ${await reasonOf(r)}`); return; }
        const d = await r.json();
        setDbPath(d.dbPath ?? "");
      })
      .catch(e => setLoadError(`Не удалось загрузить настройки: ${e}`));
    // Список ботов грузим один раз при открытии страницы
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectBot = (bot: BotItem) => {
    setSelectedId(bot.id);
    setSettings(bot);
    setForm(bot);
    setTokenMsg(null);
    setTestMsg(null);
    setWarnings([]);
    setError("");
    setNewToken("");
  };

  const handleSave = async () => {
    if (!form) return;
    setSaving(true);
    setError("");
    const res = await fetch(`/api/bots/${form.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        aiModel: form.aiModel,
        aiPromptExtra: form.aiPromptExtra,
        coffeePrompt: form.coffeePrompt,
        managerTelegramId: form.managerTelegramId,
        displayName: form.displayName,
        modules: form.modules,
        menu: form.menu,
      }),
    });
    if (!res.ok) {
      // Отказ (например, у ассистента нет прав) раньше проглатывался
      setError(await reasonOf(res));
      setSaving(false);
      return;
    }
    const d: BotItem & { warnings?: string[] } = await res.json();
    setSettings(d);
    setForm(d);
    setBots(list => list.map(b => (b.id === d.id ? d : b)));
    setWarnings(d.warnings || []);
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
    setSaving(false);
  };

  const patchMenu = (key: string, patch: Partial<MenuItem>) =>
    setForm(f => (f ? { ...f, menu: f.menu.map(m => (m.key === key ? { ...m, ...patch } : m)) } : f));

  const moveMenu = (index: number, delta: number) =>
    setForm(f => {
      if (!f) return f;
      const next = [...f.menu];
      const target = index + delta;
      if (target < 0 || target >= next.length) return f;
      [next[index], next[target]] = [next[target], next[index]];
      return { ...f, menu: next };
    });

  const toggleModule = (key: ModuleKey) =>
    setForm(f => {
      if (!f) return f;
      const has = f.modules.includes(key);
      // Бот без модулей ничего не умеет — последний снять не даём
      if (has && f.modules.length === 1) return f;
      return { ...f, modules: has ? f.modules.filter(m => m !== key) : [...f.modules, key] };
    });

  const saveToken = async (token: string) => {
    if (!form) return;
    setTokenBusy(true);
    setTokenMsg(null);
    const res = await fetch(`/api/bots/${form.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ botToken: token }),
    });
    if (!res.ok) {
      setTokenMsg({ ok: false, text: await reasonOf(res) });
      setTokenBusy(false);
      return;
    }
    const d: BotItem & { newBot?: { username?: string }; warnings?: string[] } = await res.json();
    setSettings(d);
    setForm(d);
    setBots(list => list.map(b => (b.id === d.id ? d : b)));
    setNewToken("");
    setTokenMsg({
      ok: true,
      text: d.newBot?.username
        ? `Токен принят: бот @${d.newBot.username}. Перезапуск займёт около 20 секунд.`
        : (d.warnings?.[0] ?? "Сохранено"),
    });
    setTokenBusy(false);
  };

  const toggleEnabled = async (bot: BotItem) => {
    const res = await fetch(`/api/bots/${bot.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !bot.enabled }),
    });
    if (!res.ok) { setError(await reasonOf(res)); return; }
    const d: BotItem = await res.json();
    setBots(list => list.map(b => (b.id === d.id ? d : b)));
    if (d.id === selectedId) { setSettings(d); setForm(d); }
  };

  const removeBot = async (bot: BotItem) => {
    if (!confirm(`Удалить бота «${bot.displayName}»? Его настройки и код самозаписи пропадут. Лиды и диалоги останутся.`)) return;
    const res = await fetch(`/api/bots/${bot.id}`, { method: "DELETE" });
    if (!res.ok) { setError(await reasonOf(res)); return; }
    const rest = bots.filter(b => b.id !== bot.id);
    setBots(rest);
    if (bot.id === selectedId && rest[0]) selectBot(rest[0]);
  };

  const addBot = async () => {
    setAddBusy(true);
    setAddMsg(null);
    const res = await fetch("/api/bots", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ botToken: addToken, modules: addModules }),
    });
    if (!res.ok) {
      setAddMsg({ ok: false, text: await reasonOf(res) });
      setAddBusy(false);
      return;
    }
    const d: BotItem & { notice?: string } = await res.json();
    setAddToken("");
    setAdding(false);
    setAddMsg({ ok: true, text: d.notice ?? `Бот @${d.username} добавлен` });
    await loadBots(d.id);
    setAddBusy(false);
  };

  const handleTestNotify = async () => {
    if (!form) return;
    setTesting(true);
    setTestMsg(null);
    const res = await fetch("/api/settings/bot/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ botId: form.id, managerTelegramId: form.managerTelegramId }),
    });
    setTestMsg(res.ok
      ? {
          ok: true,
          // Удачная проверка непохоже что настройка применена — если ID ещё не сохранён
          text: managerUnsaved
            ? "Дошло. Но этот ID пока не сохранён — нажмите «Сохранить»"
            : "Сообщение отправлено — проверьте Telegram",
        }
      : { ok: false, text: await reasonOf(res) });
    setTesting(false);
  };

  if (loadError) return (
    <div className="bg-red-50 border border-red-100 rounded-xl px-4 py-3 text-[12px] text-red-600 max-w-2xl">
      {loadError}
    </div>
  );

  if (!settings || !form) return (
    <div className="flex justify-center py-16">
      <div className="w-6 h-6 rounded-full border-2 border-[#111] border-t-transparent animate-spin" />
    </div>
  );

  const hasClub = form.modules.includes("club");

  return (
    <div className="space-y-5 max-w-2xl">
      <div>
        <h1 className="font-heading font-bold text-[22px] text-[#111] tracking-[-0.02em]">Настройки ботов</h1>
        <p className="text-[12px] text-[#999] mt-0.5">Боты и их возможности, токены, промты, уведомления и бэкапы</p>
      </div>

      {/* ── Список ботов ── */}
      <Section icon={Boxes} title="Боты">
        <InfoBox>
          <p className="font-medium text-[#444] mb-1">Зачем несколько ботов</p>
          У каждого бота свой токен и свой набор возможностей. Клубный отвечает резидентам,
          бот продаж — людям вне клуба. Все настройки ниже относятся к <strong>выбранному</strong> боту.
        </InfoBox>

        <div className="space-y-2">
          {bots.map(b => (
            <div
              key={b.id}
              onClick={() => selectBot(b)}
              className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 cursor-pointer transition-colors ${
                b.id === selectedId ? "border-[#111]/25 bg-white" : "border-black/[0.06] bg-white/50 hover:bg-white/80"
              }`}
            >
              <div className={`w-2 h-2 rounded-full shrink-0 ${b.enabled ? "bg-emerald-500" : "bg-[#ccc]"}`} />

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-medium text-[#111] truncate">{b.displayName}</span>
                  {b.isPrimary && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-black/5 text-[#666] shrink-0">клубный</span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className="text-[11px] text-[#bbb]">{b.username ? `@${b.username}` : "имя ещё не известно"}</span>
                  {b.modules.map(m => (
                    <span key={m} className="text-[10px] px-1.5 py-0.5 rounded bg-black/[0.04] text-[#888]">
                      {MODULE_LABEL[m]}
                    </span>
                  ))}
                  {!b.botTokenSet && <span className="text-[10px] text-red-500">без токена</span>}
                </div>
              </div>

              <button
                type="button"
                onClick={e => { e.stopPropagation(); toggleEnabled(b); }}
                title={b.enabled ? "Выключить бота" : "Включить бота"}
                className={`p-1.5 rounded-lg shrink-0 transition-colors ${
                  b.enabled ? "text-emerald-600 hover:bg-emerald-50" : "text-[#bbb] hover:bg-black/5"
                }`}
              >
                <Power className="h-3.5 w-3.5" />
              </button>

              {!b.isPrimary && (
                <button
                  type="button"
                  onClick={e => { e.stopPropagation(); removeBot(b); }}
                  title="Удалить бота"
                  className="p-1.5 rounded-lg text-[#bbb] hover:text-red-600 hover:bg-red-50 shrink-0 transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>

        {adding ? (
          <div className="space-y-3 rounded-xl border border-black/10 bg-white/70 p-3">
            <div className="space-y-1.5">
              <label className="text-[11px] font-medium text-[#888] block">Токен нового бота из @BotFather</label>
              <Input
                value={addToken}
                onChange={e => setAddToken(e.target.value)}
                placeholder="123456789:AAF…"
                className="font-mono"
                autoComplete="off"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-medium text-[#888] block">Что бот будет уметь</label>
              {(["club", "sales"] as ModuleKey[]).map(m => (
                <label key={m} className="flex items-start gap-2 cursor-pointer py-1">
                  <input
                    type="checkbox"
                    checked={addModules.includes(m)}
                    onChange={() => setAddModules(mods => mods.includes(m) ? mods.filter(x => x !== m) : [...mods, m])}
                    className="mt-0.5"
                  />
                  <span className="min-w-0">
                    <span className="text-[12px] font-medium text-[#111]">{MODULE_LABEL[m]}</span>
                    <span className="block text-[11px] text-[#999] leading-relaxed">{MODULE_HINT[m]}</span>
                  </span>
                </label>
              ))}
            </div>

            {addMsg && !addMsg.ok && (
              <p className="flex items-start gap-1.5 text-[12px] text-red-600">
                <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />{addMsg.text}
              </p>
            )}

            <div className="flex gap-2">
              <Button
                type="button"
                className="gap-2"
                disabled={addBusy || !addToken.trim() || addModules.length === 0}
                onClick={addBot}
              >
                {addBusy && <div className="w-3.5 h-3.5 rounded-full border-2 border-white border-t-transparent animate-spin" />}
                Проверить и добавить
              </Button>
              <Button type="button" variant="outline" onClick={() => { setAdding(false); setAddMsg(null); }}>
                Отмена
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" className="gap-2" onClick={() => setAdding(true)}>
              <Plus className="h-3.5 w-3.5" />
              Добавить бота
            </Button>
            {addMsg?.ok && <span className="text-[11.5px] text-emerald-600">{addMsg.text}</span>}
          </div>
        )}
      </Section>

      <BotVideoActions key={`${settings.id}:${settings.modules.join(",")}`} botId={settings.id} modules={settings.modules} />

      {/* Всё, что ниже, относится к одному боту. Без этой полосы легко поменять
          настройку не тому боту — получатель уведомлений у каждого свой */}
      <div className="flex items-center gap-2.5 rounded-2xl border border-[#111]/12 bg-[#111]/[0.03] px-4 py-3">
        <Boxes className="h-4 w-4 text-[#555] shrink-0" />
        <p className="text-[12.5px] text-[#444] leading-snug">
          Ниже — настройки бота <strong className="text-[#111]">«{settings.displayName}»</strong>
          {settings.username && <span className="text-[#999]"> (@{settings.username})</span>}
          {settings.isPrimary && <span className="text-[#999]"> · клубный</span>}.
          {bots.length > 1 && " Другого бота выбирайте в списке выше."}
        </p>
      </div>

      {/* ── Возможности выбранного бота ── */}
      <Section icon={Boxes} title={`Что умеет «${form.displayName}»`}>
        {(["club", "sales"] as ModuleKey[]).map(m => (
          <label key={m} className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={form.modules.includes(m)}
              onChange={() => toggleModule(m)}
              className="mt-0.5"
            />
            <span className="min-w-0">
              <span className="text-[12.5px] font-medium text-[#111]">{MODULE_LABEL[m]}</span>
              <span className="block text-[11.5px] text-[#999] leading-relaxed mt-0.5">{MODULE_HINT[m]}</span>
            </span>
          </label>
        ))}
        <InfoBox>
          Переключение модуля перезапускает процесс ботов — это занимает около 20 секунд.
          Обработчики подключаются один раз при запуске, поэтому на лету их не поменять.
        </InfoBox>
      </Section>

      {/* ── Бот ── */}
      <Section icon={Key} title="Токен и имя бота">
        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-[#888] block">
            Действующий токен
            {settings.botTokenSet
              ? <span className="ml-2 text-emerald-600">● активен</span>
              : <span className="ml-2 text-red-500">● не задан</span>}
            <span className="ml-2 text-[#bbb]">
              {settings.botTokenSource === "panel" ? "задан в панели" : settings.botTokenSource === "env" ? "из .env на сервере" : ""}
            </span>
          </label>
          <div className="bg-black/[0.03] border border-black/[0.06] rounded-xl px-3 py-2 font-mono text-[12px] text-[#555]">
            {settings.botToken || "—"}
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-[#888] block">Новый токен</label>
          <div className="flex gap-1.5">
            <div className="relative flex-1">
              <Input
                type={showToken ? "text" : "password"}
                value={newToken}
                onChange={e => setNewToken(e.target.value)}
                placeholder="123456789:AAF…"
                className="pr-9 font-mono"
                autoComplete="off"
              />
              <button
                type="button"
                onClick={() => setShowToken(v => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#aaa] hover:text-[#555]"
              >
                {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <Button
              type="button"
              className="shrink-0 gap-2"
              disabled={tokenBusy || !newToken.trim()}
              onClick={() => saveToken(newToken)}
            >
              {tokenBusy && <div className="w-3.5 h-3.5 rounded-full border-2 border-white border-t-transparent animate-spin" />}
              Проверить и применить
            </Button>
          </div>

          {tokenMsg && (
            <p className={`flex items-start gap-1.5 text-[12px] ${tokenMsg.ok ? "text-emerald-600" : "text-red-600"}`}>
              {tokenMsg.ok ? <Check className="h-3.5 w-3.5 mt-0.5 shrink-0" /> : <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />}
              {tokenMsg.text}
            </p>
          )}

          {settings.botTokenSource === "panel" && settings.isPrimary && !tokenBusy && (
            <button
              type="button"
              onClick={() => saveToken("")}
              className="text-[11px] text-[#999] hover:text-[#111] transition-colors underline underline-offset-2"
            >
              Вернуться к токену из .env на сервере
            </button>
          )}
        </div>

        <InfoBox>
          <p className="font-medium text-[#444] mb-1">Как это работает</p>
          Токен берётся в <strong>@BotFather → /mybots → API Token</strong>. Перед сохранением панель спрашивает у Telegram,
          чей это токен — <strong>неверный сохранить невозможно</strong>, бот продолжит работать на прежнем.
          После успешной проверки бот сам перезапустится примерно за 20 секунд и продолжит работу уже с новым токеном.
          {settings.isPrimary && (
            <>
              <br /><br />
              Если токен клубного бота в панели не задан, используется <code className="bg-black/8 px-1 py-0.5 rounded text-[11px]">BOT_TOKEN</code> из
              файла <code className="bg-black/8 px-1 py-0.5 rounded text-[11px]">.env</code> на сервере — к нему всегда можно вернуться ссылкой выше.
            </>
          )}
        </InfoBox>

        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-[#888] block">Имя бота (отображаемое в чатах)</label>
          <Input
            value={form.displayName}
            onChange={e => setForm(f => (f ? { ...f, displayName: e.target.value } : f))}
            placeholder="Quantum Club"
          />
          <p className="text-[11px] text-[#bbb]">
            Это имя видят пользователи в чате. @username{settings.username ? ` (сейчас @${settings.username})` : ""} меняется только через @BotFather — это ограничение Telegram.
          </p>
        </div>

        {warnings.length > 0 && (
          <div className="space-y-1">
            {warnings.map((w, i) => (
              <div key={i} className="flex items-start gap-2 bg-red-50 border border-red-100 rounded-xl px-3 py-2 text-[11px] text-red-600">
                <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />{w}
              </div>
            ))}
          </div>
        )}
      </Section>

      {/* ── Кнопки бота: только у клубного модуля ── */}
      {hasClub && (
        <Section icon={LayoutGrid} title="Кнопки бота">
          <InfoBox>
            <p className="font-medium text-[#444] mb-1">Меню под полем ввода в Telegram</p>
            Можно переименовать кнопки, скрыть ненужные и поменять порядок. Кнопки раскладываются по две в ряд.
            Изменения подхватываются ботом в течение минуты и появляются у резидента при следующем ответе бота —
            клавиатура в Telegram обновляется только вместе с сообщением.
          </InfoBox>

          <div className="space-y-2">
            {form.menu.map((item, i) => (
              <div
                key={item.key}
                className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 transition-colors ${
                  item.enabled ? "border-black/10 bg-white/70" : "border-black/[0.06] bg-black/[0.02]"
                }`}
              >
                {/* Порядок */}
                <div className="flex flex-col gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => moveMenu(i, -1)}
                    disabled={i === 0}
                    title="Выше"
                    className="w-5 h-4 flex items-center justify-center rounded text-[#999] hover:bg-black/6 disabled:opacity-25"
                  >
                    <ChevronUp className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveMenu(i, 1)}
                    disabled={i === form.menu.length - 1}
                    title="Ниже"
                    className="w-5 h-4 flex items-center justify-center rounded text-[#999] hover:bg-black/6 disabled:opacity-25"
                  >
                    <ChevronDown className="h-3 w-3" />
                  </button>
                </div>

                {/* Название */}
                <div className="flex-1 min-w-0">
                  <Input
                    value={item.label}
                    onChange={e => patchMenu(item.key, { label: e.target.value })}
                    placeholder="Название кнопки"
                    maxLength={40}
                    className={item.enabled ? "" : "opacity-60"}
                  />
                  <p className="text-[11px] text-[#bbb] mt-1 truncate">{MENU_HINT[item.key] ?? item.key}</p>
                </div>

                {/* Видимость */}
                <button
                  type="button"
                  onClick={() => patchMenu(item.key, { enabled: !item.enabled })}
                  title={item.enabled ? "Скрыть кнопку" : "Показать кнопку"}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-[10px] text-[11.5px] font-medium shrink-0 transition-colors ${
                    item.enabled
                      ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                      : "bg-black/5 text-[#8E8E93] hover:bg-black/10"
                  }`}
                >
                  {item.enabled ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                  {item.enabled ? "Видна" : "Скрыта"}
                </button>
              </div>
            ))}
          </div>

          {/* Предпросмотр — как меню увидит резидент */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-medium text-[#888]">Как это выглядит в Telegram</p>
            <div className="rounded-xl bg-[#EDEDED] p-2 space-y-1.5">
              {form.menu.filter(m => m.enabled && m.label.trim()).length === 0 ? (
                <p className="text-[12px] text-[#8E8E93] text-center py-2">
                  Все кнопки скрыты — меню у резидента не появится
                </p>
              ) : (
                chunk(form.menu.filter(m => m.enabled && m.label.trim()), 2).map((row, i) => (
                  <div key={i} className="flex gap-1.5">
                    {row.map(b => (
                      <div key={b.key} className="flex-1 bg-white rounded-lg px-3 py-2 text-[13px] text-[#111] text-center truncate shadow-[0_1px_1px_rgba(0,0,0,0.08)]">
                        {b.label}
                      </div>
                    ))}
                  </div>
                ))
              )}
            </div>
          </div>

          <InfoBox>
            <p className="font-medium text-[#444] mb-1">Что важно знать</p>
            <ul className="space-y-1 list-none">
              <li className="flex items-start gap-1.5"><span className="text-[#999] shrink-0">·</span>
                Скрытая кнопка перестаёт работать и у тех, у кого она осталась на экране — нажатие уйдёт в обычный ответ ИИ.</li>
              <li className="flex items-start gap-1.5"><span className="text-[#999] shrink-0">·</span>
                Переименованная кнопка продолжает работать по старому названию: у резидентов клавиатура обновится не сразу.</li>
              <li className="flex items-start gap-1.5"><span className="text-[#999] shrink-0">·</span>
                Раздел в панели остаётся доступным, даже если кнопка скрыта — прячется только вход из меню бота.</li>
            </ul>
          </InfoBox>
        </Section>
      )}

      {/* ── AI Модель ── */}
      <Section icon={Cpu} title="AI-модель">
        <InfoBox>
          <p className="font-medium text-[#444] mb-1">Как поменять модель</p>
          <ol className="space-y-1.5 mt-1">
            {[
              <>Зайдите в <strong>timeweb.cloud → Cloud AI → ваш агент</strong></>,
              <>В настройках агента найдите поле <strong>«Модель»</strong> и смените её там</>,
              <>Скопируйте точный ID модели в формате <code className="bg-black/8 px-1 py-0.5 rounded text-[11px]">провайдер/название</code>, например <code className="bg-black/8 px-1 py-0.5 rounded text-[11px]">openai/gpt-4.1</code></>,
              <>Вставьте ID сюда и нажмите «Сохранить» — бот начнёт использовать новую модель с следующего сообщения</>,
            ].map((t, i) => (
              <li key={i} className="flex items-start gap-1.5">
                <span className="text-[#aaa] font-medium shrink-0">{i + 1}.</span>
                <span>{t}</span>
              </li>
            ))}
          </ol>
        </InfoBox>

        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-[#888] block">ID модели (из Timeweb Cloud AI)</label>
          <Input
            value={form.aiModel}
            onChange={e => setForm(f => (f ? { ...f, aiModel: e.target.value } : f))}
            placeholder="openai/gpt-5.4-nano"
            className="font-mono"
          />
          <p className="text-[11px] text-[#bbb]">Текущая: {settings.aiModel}</p>
        </div>

        <InfoBox>
          <p className="font-medium text-[#444] mb-1">Где найти список всех моделей?</p>
          Зайдите в <strong>timeweb.cloud → Cloud AI → Ваш агент</strong>, там в разделе настроек видны доступные модели.
          Или перейдите по ссылке в документацию и скопируйте нужный ID модели в формате <code className="bg-black/8 px-1 py-0.5 rounded text-[11px]">провайдер/название</code>.
        </InfoBox>
      </Section>

      {/* ── Промт ── */}
      <Section icon={Bot} title="Дополнительные инструкции для AI">
        <InfoBox>
          <p className="font-medium text-[#444] mb-1">Как это работает?</p>
          Бот уже знает о мероприятиях, базе знаний и резидентах — это базовый контекст.
          Здесь вы можете добавить <strong>дополнительные правила</strong> поверх базового промта:
          как отвечать на нестандартные вопросы, какой тон использовать, что категорически нельзя говорить и т.д.
        </InfoBox>

        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-[#888] block">Дополнительные инструкции (добавляются в конец промта)</label>
          <Textarea
            value={form.aiPromptExtra}
            onChange={e => setForm(f => (f ? { ...f, aiPromptExtra: e.target.value } : f))}
            rows={8}
            placeholder={`Примеры:\n- Всегда обращайся к резидентам на «вы»\n- Если спрашивают про цену — отвечай что цены уточняются у менеджера\n- Не обсуждай конкурентов\n- Если не знаешь ответа — сразу предлагай связаться с менеджером`}
            className="font-mono text-[12px] resize-none"
          />
          <p className="text-[11px] text-[#bbb]">
            {form.aiPromptExtra.length} символов · Изменения вступают в силу сразу для всех новых сообщений
          </p>
        </div>

        <InfoBox>
          <p className="font-medium text-[#444] mb-1.5">Советы по написанию инструкций:</p>
          <ul className="space-y-1 list-none">
            {[
              "Пишите конкретно: «всегда предлагай...» вместо «попробуй предложить...»",
              "Запреты работают хорошо: «никогда не называй цены без уточнения»",
              "Можно добавить FAQ: «если спрашивают X — отвечай Y»",
              "Тон голоса: «будь формальным», «используй эмодзи умеренно»",
            ].map(t => (
              <li key={t} className="flex items-start gap-1.5">
                <span className="text-[#999] shrink-0">·</span>
                <span>{t}</span>
              </li>
            ))}
          </ul>
        </InfoBox>
      </Section>

      {/* ── Промт подбора пар: только там, где есть клубный модуль ── */}
      {hasClub && (
        <Section icon={Coffee} title="Как подбирать пары в Квантум Кофе">
          <InfoBox>
            <p className="font-medium text-[#444] mb-1">Отдельный промт для подбора</p>
            Модель читает анкеты участников — направление бизнеса, описание, рассказ о резиденте, внутренние
            пометки клуба — и предлагает пары. Здесь можно задать, что считать удачной парой.
            Оставьте пустым — используется встроенное правило: смежные или дополняющие сферы, совпадение
            запроса одного с возможностями другого, схожий масштаб бизнеса.
          </InfoBox>

          <div className="space-y-1.5">
            <label className="text-[11px] font-medium text-[#888] block">Правила подбора</label>
            <Textarea
              value={form.coffeePrompt}
              onChange={e => setForm(f => (f ? { ...f, coffeePrompt: e.target.value } : f))}
              rows={6}
              placeholder={`Примеры:\n- Своди тех, кто может стать друг другу клиентом или подрядчиком\n- Не своди прямых конкурентов\n- Учитывай масштаб: основателя крупной компании не своди с начинающим`}
              className="font-mono text-[12px] resize-none"
            />
            <p className="text-[11px] text-[#bbb]">
              {form.coffeePrompt.length} символов · Тексты знакомств собираются отдельно и только по открытым
              полям анкет — внутренние пометки резидентам не попадают
            </p>
          </div>
        </Section>
      )}

      {/* ── Уведомления ── */}
      <Section icon={Bell} title={`Кому пишет «${settings.displayName}»`}>
        <InfoBox>
          <p className="font-medium text-[#444] mb-1">Кто получает уведомления?</p>
          Бот пишет в Telegram этому человеку, когда резидент: прислал{" "}
          <strong>чек оплаты</strong>, оставил <strong>заявку на участие</strong>,
          нажал <strong>«Связаться с менеджером»</strong>, запросил{" "}
          <strong>Квантум Кофе</strong>, отправил <strong>файл в диалог</strong>{" "}
          или когда бот сам понял, что <strong>нужен живой человек</strong>.
          Укажите числовой Telegram ID нужного менеджера — у каждого бота он свой.
        </InfoBox>

        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-[#888] block">Telegram ID менеджера</label>
          <Input
            value={form.managerTelegramId}
            onChange={e => setForm(f => (f ? { ...f, managerTelegramId: e.target.value.replace(/\D/g, "") } : f))}
            placeholder="248300794"
            className="font-mono"
          />
          <p className="text-[11px] text-[#bbb]">
            Только цифры, не username. Сейчас уведомления идут на:{" "}
            <span className="text-[#888] font-mono">{settings.managerTelegramId || "никуда — получатель не указан"}</span>
          </p>

          {/* Проверка отправляет на введённый ID, а уведомления — на сохранённый.
              Без этого предупреждения удачная проверка выглядела как «настроено»,
              хотя «Сохранить» не нажато и адресат оставался прежним */}
          {managerUnsaved && (
            <div className="flex items-start gap-2 rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2 mt-1.5">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-500 shrink-0 mt-0.5" />
              <p className="text-[11.5px] text-amber-800">
                Новый ID введён, но <strong>не сохранён</strong>. Проверка уйдёт на него, а настоящие уведомления —
                по-прежнему на {settings.managerTelegramId || "никуда"}. Нажмите «Сохранить», чтобы применить.
              </p>
            </div>
          )}

          {/* Состояние доставки: раньше сбой было видно только по тишине */}
          {settings.notifyError ? (
            <div className="flex items-start gap-2 rounded-[10px] border border-red-200 bg-red-50 px-3 py-2 mt-1.5">
              <AlertTriangle className="h-3.5 w-3.5 text-red-500 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-[11.5px] text-red-700 font-medium">Уведомление не дошло</p>
                <p className="text-[11.5px] text-red-600 mt-0.5">{settings.notifyError}</p>
                {settings.notifyErrorAt && (
                  <p className="text-[10.5px] text-red-400 mt-0.5">
                    {new Date(settings.notifyErrorAt).toLocaleString("ru-RU")}
                  </p>
                )}
              </div>
            </div>
          ) : settings.notifyOkAt ? (
            <p className="text-[11px] text-emerald-600 mt-1.5">
              Последнее уведомление доставлено {new Date(settings.notifyOkAt).toLocaleString("ru-RU")}
            </p>
          ) : null}

          {/* Проверка: до этого ошибку в ID замечали только по пропавшим уведомлениям */}
          <div className="flex items-center gap-2 pt-1">
            <Button
              variant="outline"
              size="sm"
              className="gap-2"
              disabled={testing || !form.managerTelegramId}
              onClick={handleTestNotify}
            >
              {testing
                ? <div className="w-3.5 h-3.5 rounded-full border-2 border-current border-t-transparent animate-spin" />
                : <Send className="h-3.5 w-3.5" />}
              Отправить тестовое
            </Button>
            {testMsg && (
              <span className={`text-[11.5px] ${testMsg.ok ? "text-emerald-600" : "text-red-600"}`}>
                {testMsg.text}
              </span>
            )}
          </div>
        </div>

        <InfoBox>
          <p className="font-medium text-[#444] mb-1.5">Как узнать свой Telegram ID?</p>
          <ol className="space-y-1 list-none">
            {[
              "Напишите боту @userinfobot в Telegram — он покажет ваш числовой ID",
              "Или напишите вашему боту — он также покажет ID (если вы не в базе)",
              "ID выглядит так: 248300794 (только цифры, без @)",
            ].map((t, i) => (
              <li key={t} className="flex items-start gap-1.5">
                <span className="text-[#aaa] shrink-0 font-medium">{i + 1}.</span>
                <span>{t}</span>
              </li>
            ))}
          </ol>
        </InfoBox>
      </Section>

      {/* ── Бэкап ── */}
      <Section icon={Database} title="Бэкап базы данных">
        <InfoBox>
          <p className="font-medium text-[#444] mb-1">Что бэкапится?</p>
          Весь SQLite-файл базы данных: резиденты, мероприятия, диалоги, настройки — всё в одном файле.
          На этом сервере он лежит здесь:
          <code className="bg-black/8 px-1 py-0.5 rounded text-[11px] break-all">{dbPath || "путь неизвестен"}</code>
        </InfoBox>

        <div className="flex flex-col sm:flex-row gap-3">
          <Button
            variant="outline"
            className="gap-2"
            disabled={backupLoading !== null}
            onClick={async () => {
              setBackupLoading("download");
              setBackupMsg(null);
              try {
                const res = await fetch("/api/backup");
                if (!res.ok) {
                  const d = await res.json();
                  setBackupMsg({ ok: false, text: d.error || "Ошибка" });
                  return;
                }
                const blob = await res.blob();
                const cd = res.headers.get("Content-Disposition") || "";
                const match = cd.match(/filename="([^"]+)"/);
                const filename = match?.[1] ?? "backup.db";
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = filename;
                a.click();
                URL.revokeObjectURL(url);
                setBackupMsg({ ok: true, text: `Скачан: ${filename}` });
              } catch {
                setBackupMsg({ ok: false, text: "Ошибка при скачивании" });
              } finally {
                setBackupLoading(null);
              }
            }}
          >
            {backupLoading === "download"
              ? <div className="w-4 h-4 rounded-full border-2 border-current border-t-transparent animate-spin" />
              : <Download className="h-4 w-4" />}
            Скачать бэкап
          </Button>

          <Button
            variant="outline"
            className="gap-2"
            disabled={backupLoading !== null}
            onClick={async () => {
              setBackupLoading("telegram");
              setBackupMsg(null);
              try {
                const res = await fetch("/api/backup", { method: "POST" });
                const d = await res.json();
                if (d.ok) {
                  setBackupMsg({ ok: true, text: `Отправлен в Telegram: ${d.filename}` });
                } else {
                  setBackupMsg({ ok: false, text: d.error || "Ошибка" });
                }
              } catch {
                setBackupMsg({ ok: false, text: "Ошибка отправки" });
              } finally {
                setBackupLoading(null);
              }
            }}
          >
            {backupLoading === "telegram"
              ? <div className="w-4 h-4 rounded-full border-2 border-current border-t-transparent animate-spin" />
              : <Send className="h-4 w-4" />}
            Отправить в Telegram
          </Button>
        </div>

        {backupMsg && (
          <div className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-[12px] ${
            backupMsg.ok
              ? "bg-emerald-50 border border-emerald-100 text-emerald-700"
              : "bg-red-50 border border-red-100 text-red-600"
          }`}>
            {backupMsg.ok ? <Check className="h-3.5 w-3.5 shrink-0" /> : <AlertTriangle className="h-3.5 w-3.5 shrink-0" />}
            {backupMsg.text}
          </div>
        )}

        <InfoBox>
          <p className="font-medium text-[#444] mb-1">Как восстановить?</p>
          <ol className="space-y-1 list-none mt-1">
            {[
              <>Остановите процессы: <code className="bg-black/8 px-1 py-0.5 rounded text-[11px]">pm2 stop wbsurf wbsurf-bot</code></>,
              <>Замените файл <code className="bg-black/8 px-1 py-0.5 rounded text-[11px] break-all">{dbPath}</code> на скачанный бэкап (старый лучше сначала переименовать)</>,
              <>Запустите обратно: <code className="bg-black/8 px-1 py-0.5 rounded text-[11px]">pm2 start wbsurf wbsurf-bot</code></>,
            ].map((t, i) => (
              <li key={i} className="flex items-start gap-1.5">
                <span className="text-[#aaa] font-medium shrink-0">{i + 1}.</span>
                <span>{t}</span>
              </li>
            ))}
          </ol>
        </InfoBox>
      </Section>

      {/* ── Save ── */}
      <div className="flex items-center gap-3 pb-8">
        <Button onClick={handleSave} disabled={saving} className="gap-2">
          {saving
            ? <div className="w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin" />
            : saved
            ? <Check className="h-4 w-4" />
            : null}
          {saved ? "Сохранено!" : `Сохранить «${form.displayName}»`}
        </Button>
        {saved && <p className="text-[12px] text-emerald-600 font-medium">Изменения вступят в силу для следующих сообщений бота</p>}
        {error && (
          <p className="flex items-center gap-1.5 text-[12px] text-red-600 font-medium">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />{error}
          </p>
        )}
      </div>
    </div>
  );
}
