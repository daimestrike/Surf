"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { BotVideoActions } from "@/components/admin/video-notes";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Check, Bot, Bell, Cpu, Key, AlertTriangle, Database, Download, Send, LayoutGrid, Eye, EyeOff, ChevronUp, ChevronDown, Plus, Power, Trash2, Boxes, Coffee, Radar, Sheet, ExternalLink, RefreshCw, Video, ShieldCheck } from "lucide-react";
import { ask } from "@/components/ui/feedback";
import { PageIcon } from "@/components/admin/page-icon";
import { ChatModeration, CatcherIncidents, type Incident, type ModerationChat } from "@/components/admin/catcher-moderation";

interface MenuItem {
  key: string;
  label: string;
  enabled: boolean;
}

type ModuleKey = "club" | "sales" | "catcher" | "tournament";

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
  catcher: "Ловец заявок",
  tournament: "Турнир",
};

const MODULE_HINT: Record<ModuleKey, string> = {
  club: "Мероприятия, база знаний, Квантум Кофе, фотоальбомы, диалог с менеджером. Отвечает только резидентам из базы.",
  sales: "Тарифы, заявки и чеки от людей вне клуба. Оплативший становится резидентом и получает ссылку в клубного бота.",
  catcher: "Сидит в чатах и группах и молча ловит заявки: интерес к клубу (распознаёт ИИ), обращения к боту, запросы на вступление в группу. Заявки — в Воронку → «Новые», менеджеру — уведомление. В группы не пишет.",
  tournament: "Регистрация на турнир (падел и т.п.): анкета, реквизиты по кнопке организатора, чеки и подтверждение оплаты. Тексты, взносы и QR — в разделе «Турниры». Ставьте отдельному боту, без других модулей.",
};

const MENU_HINT: Record<string, string> = {
  events: "Список ближайших мероприятий с записью",
  coffee: "Заявка на Квантум Кофе — уведомление уходит менеджеру",
  photos: "Фотоотчёты с прошедших мероприятий",
  knowledge: "База знаний по разделам",
  manager: "Запрос на связь с менеджером — диалог помечается как ждущий ответа",
};

function Section({ icon: Icon, title, badge, children }: {
  icon: React.ElementType; title: string; badge?: string; children: React.ReactNode;
}) {
  return (
    <div className="surface overflow-hidden">
      <div className="flex items-center gap-2.5 px-5 py-4 border-b border-black/[0.04]">
        <div className="w-7 h-7 rounded-lg bg-black/5 flex items-center justify-center shrink-0">
          <Icon className="h-3.5 w-3.5 text-[#3f3f44]" />
        </div>
        <h2 className="font-semibold text-[14px] text-[#111] mr-auto">{title}</h2>
        {/* Подсказка, как применяется блок: сразу или общей кнопкой «Сохранить» */}
        {badge && <span className="text-[11px] text-[#6e6e73] bg-black/[0.04] rounded-md px-2 py-0.5 shrink-0">{badge}</span>}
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
    <div className="bg-black/[0.03] border border-black/[0.06] rounded-xl px-4 py-3 text-[12px] text-[#4a4a4f] leading-relaxed">
      {children}
    </div>
  );
}

const Spinner = ({ white }: { white?: boolean }) => (
  <div className={`w-3.5 h-3.5 rounded-full border-2 border-t-transparent animate-spin ${white ? "border-white" : "border-current"}`} />
);

/**
 * Вкладки выбранного бота. Раньше всё шло одной лентой на 11 блоков, вперемешку
 * с общим бэкапом, и единственная «Сохранить» была в самом низу — было
 * непонятно, к какому боту относится блок и что уже применилось.
 */
type TabKey = "main" | "notify" | "ai" | "menu" | "video" | "catcher";

const TAB_HINT: Record<TabKey, string> = {
  main: "Что бот умеет, как называется и с каким токеном работает",
  notify: "Кому бот пишет о чеках, заявках и вопросах к менеджеру",
  ai: "Какой моделью и по каким правилам бот отвечает",
  menu: "Кнопки под полем ввода у резидентов в Telegram",
  video: "Видеокружки на /start и другие действия бота",
  catcher: "Где ловец ищет заявки и куда их складывает",
};

const sameModules = (a: ModuleKey[], b: ModuleKey[]) => [...a].sort().join() === [...b].sort().join();

export default function SettingsPage() {
  const params = useSearchParams();
  const [area, setArea] = useState<"bots" | "backup">(() => (params.get("tab") === "backup" ? "backup" : "bots"));
  // ?google — вернулись из входа в Google: сразу вкладка ловца, там блок таблицы
  const [tab, setTab] = useState<TabKey>(() => {
    if (params.has("google")) return "catcher";
    const t = params.get("tab");
    return t && t in TAB_HINT ? (t as TabKey) : "main";
  });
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

  /** «123,456» и «123, 456» — одно и то же: не пугаем «не сохранено» из-за пробела */
  const normIds = (v: string) => v.split(/[\s,;]+/).filter(Boolean).join(",");
  /** Что изменено и не сохранено — по вкладкам, чтобы показать точку на вкладке */
  const dirtyBy: Record<TabKey, boolean> = {
    main: !!form && !!settings && (form.displayName !== settings.displayName || !sameModules(form.modules, settings.modules)),
    notify: !!form && !!settings && normIds(form.managerTelegramId) !== normIds(settings.managerTelegramId),
    ai: !!form && !!settings && (form.aiModel !== settings.aiModel || form.aiPromptExtra !== settings.aiPromptExtra || form.coffeePrompt !== settings.coffeePrompt),
    menu: !!form && !!settings && JSON.stringify(form.menu) !== JSON.stringify(settings.menu),
    video: false,
    catcher: false,
  };
  const dirty = Object.values(dirtyBy).some(Boolean);

  /**
   * Введён не тот ID, что сохранён. Тогда «Отправить тестовое» проверит введённый,
   * а настоящие уведомления продолжат идти на сохранённый — об этом надо предупредить.
   */
  const managerUnsaved = dirtyBy.notify;

  // Закрыть вкладку с несохранённым — браузер переспросит
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  /** Вкладка в адресе — ссылку можно переслать, обновление страницы её не сбрасывает */
  const remember = (key: string) => {
    const q = new URLSearchParams(window.location.search);
    q.set("tab", key);
    window.history.replaceState(null, "", `${window.location.pathname}?${q}`);
  };
  const openTab = (key: TabKey) => { setTab(key); remember(key); };
  const openArea = (a: "bots" | "backup") => { setArea(a); remember(a === "backup" ? "backup" : tab); };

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

    // Вернулись из входа в Google — сразу открываем бота-ловца, там блок таблицы
    const fromGoogle = !preferId && !selectedId && typeof window !== "undefined" && new URLSearchParams(window.location.search).has("google");
    const pick = list.find(b => b.id === preferId) ?? list.find(b => b.id === selectedId)
      ?? (fromGoogle ? list.find(b => b.modules.includes("catcher")) : undefined) ?? list[0];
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

  const selectBot = async (bot: BotItem) => {
    if (bot.id === selectedId) return;
    // Иначе правки молча пропадали при переходе к другому боту
    if (dirty && !await ask(`У «${settings?.displayName}» есть несохранённые изменения. Перейти к «${bot.displayName}» без сохранения?`)) return;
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

  const discard = () => { if (settings) setForm(settings); setError(""); };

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
    // Токен применяется сам по себе — несохранённые правки в форме не трогаем
    setSettings(d);
    setForm(f => (f ? { ...f, botToken: d.botToken, botTokenSet: d.botTokenSet, botTokenSource: d.botTokenSource, username: d.username } : d));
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
    if (d.id === selectedId) { setSettings(d); setForm(f => (f ? { ...f, enabled: d.enabled } : d)); }
  };

  const removeBot = async (bot: BotItem) => {
    if (!await ask(`Удалить бота «${bot.displayName}»? Его настройки и код самозаписи пропадут. Лиды и диалоги останутся.`)) return;
    const res = await fetch(`/api/bots/${bot.id}`, { method: "DELETE" });
    if (!res.ok) { setError(await reasonOf(res)); return; }
    const rest = bots.filter(b => b.id !== bot.id);
    setBots(rest);
    if (bot.id === selectedId && rest[0]) {
      setSelectedId(rest[0].id); setSettings(rest[0]); setForm(rest[0]);
      setTokenMsg(null); setTestMsg(null); setWarnings([]); setError(""); setNewToken("");
    }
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
    setTab("main");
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
            : "Сообщение отправлено каждому получателю — проверьте Telegram",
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
  const tabs: { key: TabKey; label: string; icon: React.ElementType }[] = [
    { key: "main", label: "Основное", icon: Boxes },
    { key: "notify", label: "Уведомления", icon: Bell },
    { key: "ai", label: "Ответы ИИ", icon: Bot },
    ...(hasClub ? [{ key: "menu" as const, label: "Кнопки", icon: LayoutGrid }] : []),
    { key: "video", label: "Кружки", icon: Video },
    // Ловец настраивается по сохранённым модулям: его чаты и таблица живут на сервере
    ...(settings.modules.includes("catcher") ? [{ key: "catcher" as const, label: "Ловец заявок", icon: Radar }] : []),
  ];
  const active: TabKey = tabs.some(t => t.key === tab) ? tab : "main";
  const dirtyTabs = tabs.filter(t => dirtyBy[t.key]).map(t => t.label);

  return (
    <div className="max-w-2xl space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <div className="flex items-center gap-2.5">
            <PageIcon />
            <h1 className="page-title">Настройки ботов</h1>
          </div>
          <p className="text-[12px] text-[#6e6e73] mt-0.5">
            {area === "bots" ? "Каждый бот настраивается отдельно: выберите его и нужную вкладку" : "Общее для всей панели — не зависит от бота"}
          </p>
        </div>
        <div className="flex rounded-xl bg-black/[0.05] p-1">
          {([["bots", "Боты", Boxes], ["backup", "База данных", Database]] as const).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => openArea(key)}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors ${
                area === key ? "bg-white text-[#111] shadow-[0_1px_2px_rgba(0,0,0,0.08)]" : "text-[#545458] hover:text-[#111]"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />{label}
            </button>
          ))}
        </div>
      </div>

      {area === "backup" ? <BackupSection dbPath={dbPath} /> : (
        <>
          {/* ── Какой бот настраиваем ── */}
          <div className="space-y-2">
            <div className="grid gap-2 sm:grid-cols-2">
              {bots.map(b => {
                const current = b.id === selectedId;
                return (
                  <div
                    key={b.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => selectBot(b)}
                    onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectBot(b); } }}
                    className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 cursor-pointer transition-colors ${
                      current ? "border-[#111]/40 bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06)]" : "border-black/[0.06] bg-white/50 hover:bg-white/80"
                    }`}
                  >
                    <div
                      title={b.enabled ? "Работает" : "Выключен"}
                      className={`w-2 h-2 rounded-full shrink-0 ${b.enabled ? "bg-emerald-500" : "bg-[#ccc]"}`}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[13px] font-medium text-[#111] truncate">{b.displayName}</span>
                        {b.isPrimary && <span className="text-[10px] px-1.5 py-0.5 rounded bg-black/5 text-[#4a4a4f] shrink-0">клубный</span>}
                        {current && dirty && <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" title="Есть несохранённые изменения" />}
                      </div>
                      <div className="flex flex-wrap items-center gap-1 mt-0.5">
                        <span className="text-[11px] text-[#86868b] mr-0.5">{b.username ? `@${b.username}` : "имя ещё не известно"}</span>
                        {b.modules.map(m => (
                          <span key={m} className="text-[10px] px-1.5 py-0.5 rounded bg-black/[0.04] text-[#636366]">{MODULE_LABEL[m]}</span>
                        ))}
                        {!b.botTokenSet && <span className="text-[10px] text-red-500">без токена</span>}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={e => { e.stopPropagation(); toggleEnabled(b); }}
                      title={b.enabled ? "Выключить бота" : "Включить бота"}
                      className={`p-1.5 rounded-lg shrink-0 transition-colors ${
                        b.enabled ? "text-emerald-600 hover:bg-emerald-50" : "text-[#86868b] hover:bg-black/5"
                      }`}
                    >
                      <Power className="h-3.5 w-3.5" />
                    </button>
                    {!b.isPrimary && (
                      <button
                        type="button"
                        onClick={e => { e.stopPropagation(); removeBot(b); }}
                        title="Удалить бота"
                        className="p-1.5 rounded-lg text-[#86868b] hover:text-red-600 hover:bg-red-50 shrink-0 transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
              {!adding && (
                <button
                  type="button"
                  onClick={() => setAdding(true)}
                  className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-black/15 px-3 py-2.5 text-[13px] text-[#545458] hover:bg-white/60 hover:text-[#111] transition-colors min-h-[56px]"
                >
                  <Plus className="h-3.5 w-3.5" />Добавить бота
                </button>
              )}
            </div>
            {addMsg?.ok && <p className="text-[12px] text-emerald-600">{addMsg.text}</p>}

            {adding && (
              <div className="space-y-3 rounded-xl border border-black/10 bg-white/70 p-4">
                <p className="text-[13px] font-medium text-[#111]">Новый бот</p>
                <div className="space-y-1.5">
                  <label className="text-[11px] font-medium text-[#636366] block">Токен из @BotFather</label>
                  <Input
                    value={addToken}
                    onChange={e => setAddToken(e.target.value)}
                    placeholder="123456789:AAF…"
                    className="font-mono"
                    autoComplete="off"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[11px] font-medium text-[#636366] block">Что бот будет уметь</label>
                  {(["club", "sales", "catcher", "tournament"] as ModuleKey[]).map(m => (
                    <label key={m} className="flex items-start gap-2 cursor-pointer py-1">
                      <input
                        type="checkbox"
                        checked={addModules.includes(m)}
                        onChange={() => setAddModules(mods => mods.includes(m) ? mods.filter(x => x !== m) : [...mods, m])}
                        className="mt-0.5"
                      />
                      <span className="min-w-0">
                        <span className="text-[12px] font-medium text-[#111]">{MODULE_LABEL[m]}</span>
                        <span className="block text-[11px] text-[#6e6e73] leading-relaxed">{MODULE_HINT[m]}</span>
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
                    {addBusy && <Spinner white />}
                    Проверить и добавить
                  </Button>
                  <Button type="button" variant="outline" onClick={() => { setAdding(false); setAddMsg(null); }}>
                    Отмена
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* ── Шапка выбранного бота и вкладки ── */}
          <div className="surface overflow-hidden">
            <div className="flex items-center gap-2.5 px-5 pt-4">
              <div className="w-8 h-8 rounded-lg bg-[#111] text-white flex items-center justify-center shrink-0">
                <Bot className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[14px] font-semibold text-[#111] truncate">
                  {settings.displayName}
                  {settings.username && <span className="font-normal text-[#6e6e73]"> · @{settings.username}</span>}
                </p>
                <p className="text-[12px] text-[#6e6e73]">{TAB_HINT[active]}</p>
              </div>
            </div>
            <div className="flex gap-0.5 overflow-x-auto px-3 mt-3" role="tablist">
              {tabs.map(t => (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={active === t.key}
                  onClick={() => openTab(t.key)}
                  className={`relative flex items-center gap-1.5 whitespace-nowrap shrink-0 px-3 py-2.5 text-[13px] font-medium border-b-2 transition-colors ${
                    active === t.key ? "border-[#111] text-[#111]" : "border-transparent text-[#636366] hover:text-[#111]"
                  }`}
                >
                  <t.icon className="h-3.5 w-3.5" />
                  {t.label}
                  {dirtyBy[t.key] && <span className="w-1.5 h-1.5 rounded-full bg-amber-500" title="Не сохранено" />}
                </button>
              ))}
            </div>
          </div>

          {warnings.length > 0 && (
            <div className="space-y-1">
              {warnings.map((w, i) => (
                <div key={i} className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 text-[12px] text-amber-800">
                  <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />{w}
                </div>
              ))}
            </div>
          )}

          {/* ── Основное ── */}
          {active === "main" && (
            <>
              <Section icon={Boxes} title="Что умеет бот">
                {(["club", "sales", "catcher", "tournament"] as ModuleKey[]).map(m => (
                  <label key={m} className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.modules.includes(m)}
                      onChange={() => toggleModule(m)}
                      className="mt-0.5"
                    />
                    <span className="min-w-0">
                      <span className="text-[13px] font-medium text-[#111]">{MODULE_LABEL[m]}</span>
                      <span className="block text-[12px] text-[#6e6e73] leading-relaxed mt-0.5">{MODULE_HINT[m]}</span>
                    </span>
                  </label>
                ))}
                <p className="text-[11px] text-[#86868b]">
                  После сохранения процесс ботов перезапустится — это около 20 секунд.
                  Вкладка «Ловец заявок» появится, когда модуль будет сохранён.
                </p>
              </Section>

              <Section icon={Bot} title="Имя бота">
                <div className="space-y-1.5">
                  <Input
                    value={form.displayName}
                    onChange={e => setForm(f => (f ? { ...f, displayName: e.target.value } : f))}
                    placeholder="Quantum Club"
                  />
                  <p className="text-[11px] text-[#86868b]">
                    Это имя видят пользователи в чате. @username{settings.username ? ` (сейчас @${settings.username})` : ""} меняется
                    только через @BotFather — это ограничение Telegram.
                  </p>
                </div>
              </Section>

              <Section icon={Key} title="Токен" badge="применяется сразу">
                <div className="space-y-1.5">
                  <label className="text-[11px] font-medium text-[#636366] block">
                    Сейчас
                    {settings.botTokenSet
                      ? <span className="ml-2 text-emerald-600">● активен</span>
                      : <span className="ml-2 text-red-500">● не задан</span>}
                    <span className="ml-2 text-[#86868b]">
                      {settings.botTokenSource === "panel" ? "задан в панели" : settings.botTokenSource === "env" ? "из .env на сервере" : ""}
                    </span>
                  </label>
                  <div className="bg-black/[0.03] border border-black/[0.06] rounded-xl px-3 py-2 font-mono text-[12px] text-[#3f3f44]">
                    {settings.botToken || "—"}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] font-medium text-[#636366] block">Заменить на новый</label>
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
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#86868b] hover:text-[#3f3f44]"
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
                      {tokenBusy && <Spinner white />}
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
                      className="text-[11px] text-[#6e6e73] hover:text-[#111] transition-colors underline underline-offset-2"
                    >
                      Вернуться к токену из .env на сервере
                    </button>
                  )}
                </div>

                <InfoBox>
                  Токен — в <strong>@BotFather → /mybots → API Token</strong>. Панель сначала спрашивает у Telegram,
                  чей это токен: <strong>неверный сохранить нельзя</strong>, бот продолжит работать на прежнем.
                  После проверки бот перезапустится примерно за 20 секунд.
                  {settings.isPrimary && (
                    <> Если токен клубного бота в панели не задан, берётся <code className="bg-black/8 px-1 py-0.5 rounded text-[11px]">BOT_TOKEN</code> из
                      {" "}<code className="bg-black/8 px-1 py-0.5 rounded text-[11px]">.env</code> на сервере.</>
                  )}
                </InfoBox>
              </Section>
            </>
          )}

          {/* ── Уведомления ── */}
          {active === "notify" && (
            <Section icon={Bell} title="Кому бот пишет">
              <InfoBox>
                Бот пишет в Telegram этим людям, когда резидент прислал <strong>чек оплаты</strong>, оставил{" "}
                <strong>заявку на участие</strong>, нажал <strong>«Связаться с менеджером»</strong>, запросил{" "}
                <strong>Квантум Кофе</strong>, отправил <strong>файл в диалог</strong> или когда бот сам понял, что
                {" "}<strong>нужен живой человек</strong>. У каждого бота получатели свои. Кнопки под уведомлением
                («Принять в клуб», продления) работают у любого из получателей.
              </InfoBox>

              <div className="space-y-1.5">
                <label className="text-[11px] font-medium text-[#636366] block">Telegram ID получателей</label>
                <Input
                  value={form.managerTelegramId}
                  onChange={e => setForm(f => (f ? { ...f, managerTelegramId: e.target.value.replace(/[^\d,\s]/g, "") } : f))}
                  placeholder="248300794, 895985611"
                  className="font-mono"
                />
                <p className="text-[11px] text-[#86868b]">
                  Только цифры, не username. Несколько человек — через запятую; каждый должен хотя бы раз написать
                  этому боту, иначе Telegram не даст боту написать первым. Сейчас уведомления идут на:{" "}
                  <span className="text-[#636366] font-mono">{settings.managerTelegramId || "никуда — получатель не указан"}</span>
                </p>

                {/* Проверка отправляет на введённый ID, а уведомления — на сохранённый.
                    Без этого предупреждения удачная проверка выглядела как «настроено»,
                    хотя «Сохранить» не нажато и адресат оставался прежним */}
                {managerUnsaved && (
                  <div className="flex items-start gap-2 rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2 mt-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-500 shrink-0 mt-0.5" />
                    <p className="text-[12px] text-amber-800">
                      Новый ID введён, но <strong>не сохранён</strong>. Проверка уйдёт на него, а настоящие уведомления —
                      по-прежнему на {settings.managerTelegramId || "никуда"}. Нажмите «Сохранить» внизу.
                    </p>
                  </div>
                )}

                {/* Состояние доставки: раньше сбой было видно только по тишине */}
                {settings.notifyError ? (
                  <div className="flex items-start gap-2 rounded-[10px] border border-red-200 bg-red-50 px-3 py-2 mt-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 text-red-500 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-[12px] text-red-700 font-medium">Уведомление не дошло</p>
                      <p className="text-[12px] text-red-600 mt-0.5 whitespace-pre-line">{settings.notifyError}</p>
                      {settings.notifyErrorAt && (
                        <p className="text-[11px] text-red-400 mt-0.5">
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
                    {testing ? <Spinner /> : <Send className="h-3.5 w-3.5" />}
                    Отправить тестовое
                  </Button>
                  {testMsg && (
                    <span className={`text-[12px] ${testMsg.ok ? "text-emerald-600" : "text-red-600"}`}>
                      {testMsg.text}
                    </span>
                  )}
                </div>
              </div>

              <InfoBox>
                <p className="font-medium text-[#444] mb-1">Как узнать Telegram ID</p>
                Напишите боту @userinfobot — он покажет числовой ID. Или напишите этому боту: если вас нет в базе,
                он тоже покажет ID. Выглядит так: 248300794.
              </InfoBox>
            </Section>
          )}

          {/* ── Ответы ИИ ── */}
          {active === "ai" && (
            <>
              <Section icon={Bot} title="Дополнительные правила для ответов">
                <p className="text-[12px] text-[#545458] leading-relaxed">
                  Бот уже знает мероприятия, базу знаний и резидентов. Здесь — правила поверх этого:
                  тон, ответы на частые вопросы, что говорить нельзя.
                </p>
                <div className="space-y-1.5">
                  <Textarea
                    value={form.aiPromptExtra}
                    onChange={e => setForm(f => (f ? { ...f, aiPromptExtra: e.target.value } : f))}
                    rows={8}
                    placeholder={`Например:\n- Всегда обращайся к резидентам на «вы»\n- Если спрашивают про цену — отвечай, что цены уточняются у менеджера\n- Не обсуждай конкурентов\n- Если не знаешь ответа — предложи связаться с менеджером`}
                    className="font-mono text-[12px] resize-none"
                  />
                  <p className="text-[11px] text-[#86868b]">
                    {form.aiPromptExtra.length} символов · действует со следующего сообщения после сохранения
                  </p>
                </div>
                <InfoBox>
                  <p className="font-medium text-[#444] mb-1">Как писать, чтобы работало</p>
                  Конкретно: «всегда предлагай…», а не «попробуй предложить…». Запреты работают хорошо:
                  «никогда не называй цены». Можно FAQ: «если спрашивают X — отвечай Y».
                </InfoBox>
              </Section>

              {hasClub && (
                <Section icon={Coffee} title="Подбор пар в Квантум Кофе">
                  <p className="text-[12px] text-[#545458] leading-relaxed">
                    Модель читает анкеты участников и предлагает пары. Здесь можно задать, что считать удачной парой.
                    Пусто — встроенное правило: смежные сферы, запрос одного совпадает с возможностями другого, схожий масштаб.
                  </p>
                  <div className="space-y-1.5">
                    <Textarea
                      value={form.coffeePrompt}
                      onChange={e => setForm(f => (f ? { ...f, coffeePrompt: e.target.value } : f))}
                      rows={6}
                      placeholder={`Например:\n- Своди тех, кто может стать друг другу клиентом или подрядчиком\n- Не своди прямых конкурентов\n- Основателя крупной компании не своди с начинающим`}
                      className="font-mono text-[12px] resize-none"
                    />
                    <p className="text-[11px] text-[#86868b]">
                      {form.coffeePrompt.length} символов · тексты знакомств собираются только по открытым полям анкет —
                      внутренние пометки резидентам не попадают
                    </p>
                  </div>
                </Section>
              )}

              <Section icon={Cpu} title="Модель">
                <div className="space-y-1.5">
                  <label className="text-[11px] font-medium text-[#636366] block">ID модели из Timeweb Cloud AI</label>
                  <Input
                    value={form.aiModel}
                    onChange={e => setForm(f => (f ? { ...f, aiModel: e.target.value } : f))}
                    placeholder="openai/gpt-5.4-nano"
                    className="font-mono"
                  />
                  <p className="text-[11px] text-[#86868b]">Сейчас: <span className="font-mono">{settings.aiModel}</span></p>
                </div>
                <InfoBox>
                  Менять стоит только если знаете зачем. Список моделей — в <strong>timeweb.cloud → Cloud AI → ваш агент</strong>.
                  ID пишется как <code className="bg-black/8 px-1 py-0.5 rounded text-[11px]">провайдер/название</code>,
                  например <code className="bg-black/8 px-1 py-0.5 rounded text-[11px]">openai/gpt-4.1</code>.
                </InfoBox>
              </Section>
            </>
          )}

          {/* ── Кнопки меню: только у клубного модуля ── */}
          {active === "menu" && (
            <Section icon={LayoutGrid} title="Кнопки меню в Telegram">
              <p className="text-[12px] text-[#545458] leading-relaxed">
                Переименуйте, скройте или переставьте кнопки — по две в ряд. У резидента меню обновится со следующим
                ответом бота: клавиатура в Telegram меняется только вместе с сообщением.
              </p>

              <div className="space-y-2">
                {form.menu.map((item, i) => (
                  <div
                    key={item.key}
                    className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 transition-colors ${
                      item.enabled ? "border-black/10 bg-white/70" : "border-black/[0.06] bg-black/[0.02]"
                    }`}
                  >
                    <div className="flex flex-col gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => moveMenu(i, -1)}
                        disabled={i === 0}
                        title="Выше"
                        className="w-5 h-4 flex items-center justify-center rounded text-[#6e6e73] hover:bg-black/6 disabled:opacity-25"
                      >
                        <ChevronUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveMenu(i, 1)}
                        disabled={i === form.menu.length - 1}
                        title="Ниже"
                        className="w-5 h-4 flex items-center justify-center rounded text-[#6e6e73] hover:bg-black/6 disabled:opacity-25"
                      >
                        <ChevronDown className="h-3 w-3" />
                      </button>
                    </div>

                    <div className="flex-1 min-w-0">
                      <Input
                        value={item.label}
                        onChange={e => patchMenu(item.key, { label: e.target.value })}
                        placeholder="Название кнопки"
                        maxLength={40}
                        className={item.enabled ? "" : "opacity-60"}
                      />
                      <p className="text-[11px] text-[#86868b] mt-1 truncate">{MENU_HINT[item.key] ?? item.key}</p>
                    </div>

                    <button
                      type="button"
                      onClick={() => patchMenu(item.key, { enabled: !item.enabled })}
                      title={item.enabled ? "Скрыть кнопку" : "Показать кнопку"}
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-[10px] text-[12px] font-medium shrink-0 transition-colors ${
                        item.enabled
                          ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                          : "bg-black/5 text-[#6e6e73] hover:bg-black/10"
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
                <p className="text-[11px] font-medium text-[#636366]">Как это выглядит в Telegram</p>
                <div className="rounded-xl bg-[#EDEDED] p-2 space-y-1.5">
                  {form.menu.filter(m => m.enabled && m.label.trim()).length === 0 ? (
                    <p className="text-[12px] text-[#6e6e73] text-center py-2">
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
                <ul className="space-y-1 list-none">
                  <li className="flex items-start gap-1.5"><span className="text-[#6e6e73] shrink-0">·</span>
                    Скрытая кнопка перестаёт работать и у тех, у кого она осталась на экране — нажатие уйдёт в обычный ответ ИИ.</li>
                  <li className="flex items-start gap-1.5"><span className="text-[#6e6e73] shrink-0">·</span>
                    Переименованная кнопка продолжает работать по старому названию, пока у резидентов не обновится клавиатура.</li>
                  <li className="flex items-start gap-1.5"><span className="text-[#6e6e73] shrink-0">·</span>
                    Раздел в панели остаётся доступным, даже если кнопка скрыта — прячется только вход из меню бота.</li>
                </ul>
              </InfoBox>
            </Section>
          )}

          {/* ── Видеокружки: сохраняются своей кнопкой ── */}
          {active === "video" && (
            <BotVideoActions key={`${settings.id}:${settings.modules.join(",")}`} botId={settings.id} modules={settings.modules} />
          )}

          {/* ── Ловец: чаты и таблица меняются сразу ── */}
          {active === "catcher" && (
            <>
              <CatcherChats botId={settings.id} username={settings.username} />
              <CatcherSheet />
            </>
          )}

          {/* ── Сохранение: всегда под рукой и говорит, что именно не сохранено ── */}
          {(dirty || saved || error) && (
            <div className="sticky bottom-4 z-20">
              <div className={`flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3 shadow-[0_8px_24px_rgba(0,0,0,0.10)] ${
                error ? "border-red-200 bg-red-50" : dirty ? "border-amber-200 bg-[#FFFBF2]" : "border-emerald-200 bg-emerald-50"
              }`}>
                <div className="flex-1 min-w-[180px] text-[12px] leading-snug">
                  {error ? (
                    <p className="flex items-start gap-1.5 text-red-700 font-medium">
                      <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />{error}
                    </p>
                  ) : dirty ? (
                    <>
                      <p className="font-medium text-[#111]">Не сохранено у «{settings.displayName}»</p>
                      <p className="text-[#8a6d2b]">{dirtyTabs.join(", ")}</p>
                    </>
                  ) : (
                    <p className="flex items-center gap-1.5 text-emerald-700 font-medium">
                      <Check className="h-3.5 w-3.5" />Сохранено — бот подхватит со следующего сообщения
                    </p>
                  )}
                </div>
                {dirty && (
                  <>
                    <Button type="button" variant="outline" size="sm" onClick={discard} disabled={saving}>
                      Отменить
                    </Button>
                    <Button type="button" size="sm" onClick={handleSave} disabled={saving} className="gap-2">
                      {saving && <Spinner white />}
                      Сохранить
                    </Button>
                  </>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Бэкап — общий для всей панели, к ботам не относится */
function BackupSection({ dbPath }: { dbPath: string }) {
  const [busy, setBusy] = useState<"download" | "telegram" | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const download = async () => {
    setBusy("download");
    setMsg(null);
    try {
      const res = await fetch("/api/backup");
      if (!res.ok) {
        const d = await res.json().catch(() => null);
        setMsg({ ok: false, text: d?.error || "Ошибка" });
        return;
      }
      const blob = await res.blob();
      const cd = res.headers.get("Content-Disposition") || "";
      const filename = cd.match(/filename="([^"]+)"/)?.[1] ?? "backup.db";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      setMsg({ ok: true, text: `Скачан: ${filename}` });
    } catch {
      setMsg({ ok: false, text: "Ошибка при скачивании" });
    } finally {
      setBusy(null);
    }
  };

  const toTelegram = async () => {
    setBusy("telegram");
    setMsg(null);
    try {
      const res = await fetch("/api/backup", { method: "POST" });
      const d = await res.json();
      setMsg(d.ok ? { ok: true, text: `Отправлен в Telegram: ${d.filename}` } : { ok: false, text: d.error || "Ошибка" });
    } catch {
      setMsg({ ok: false, text: "Ошибка отправки" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section icon={Database} title="Резервная копия базы данных">
      <p className="text-[12px] text-[#545458] leading-relaxed">
        Вся база одним файлом: резиденты, мероприятия, диалоги, настройки. На сервере она лежит здесь:{" "}
        <code className="bg-black/[0.05] px-1 py-0.5 rounded text-[11px] break-all">{dbPath || "путь неизвестен"}</code>
      </p>

      <div className="flex flex-col sm:flex-row gap-3">
        <Button variant="outline" className="gap-2" disabled={busy !== null} onClick={download}>
          {busy === "download" ? <Spinner /> : <Download className="h-4 w-4" />}
          Скачать бэкап
        </Button>
        <Button variant="outline" className="gap-2" disabled={busy !== null} onClick={toTelegram}>
          {busy === "telegram" ? <Spinner /> : <Send className="h-4 w-4" />}
          Отправить в Telegram
        </Button>
      </div>

      {msg && (
        <div className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-[12px] ${
          msg.ok ? "bg-emerald-50 border border-emerald-100 text-emerald-700" : "bg-red-50 border border-red-100 text-red-600"
        }`}>
          {msg.ok ? <Check className="h-3.5 w-3.5 shrink-0" /> : <AlertTriangle className="h-3.5 w-3.5 shrink-0" />}
          {msg.text}
        </div>
      )}

      <InfoBox>
        <p className="font-medium text-[#444] mb-1">Как восстановить</p>
        <ol className="space-y-1 list-none mt-1">
          {[
            <>Остановите процессы: <code className="bg-black/8 px-1 py-0.5 rounded text-[11px]">pm2 stop wbsurf wbsurf-bot</code></>,
            <>Замените файл <code className="bg-black/8 px-1 py-0.5 rounded text-[11px] break-all">{dbPath}</code> на скачанный бэкап (старый лучше сначала переименовать)</>,
            <>Запустите обратно: <code className="bg-black/8 px-1 py-0.5 rounded text-[11px]">pm2 start wbsurf wbsurf-bot</code></>,
          ].map((t, i) => (
            <li key={i} className="flex items-start gap-1.5">
              <span className="text-[#86868b] font-medium shrink-0">{i + 1}.</span>
              <span>{t}</span>
            </li>
          ))}
        </ol>
      </InfoBox>
    </Section>
  );
}

interface CatcherChatRow extends ModerationChat {
  type: string; enabled: boolean; leads: number;
}

/**
 * Где сидит ловец заявок и видит ли он там сообщения. Telegram показывает
 * боту в группе всё, только если бот — админ или у него выключена Group
 * Privacy; иначе он видит лишь команды и обращения к себе. Без этой подсказки
 * ловец молчал бы, и было бы непонятно почему
 */
function CatcherChats({ botId, username }: { botId: string; username: string }) {
  const [data, setData] = useState<{ canReadAllGroups: boolean; chats: CatcherChatRow[]; incidents: Incident[] } | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch(`/api/bots/${botId}/chats`);
    if (r.ok) setData(await r.json());
    else setError("Не удалось загрузить чаты");
  }, [botId]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load(); }, [load]);

  const toggle = async (c: CatcherChatRow) => {
    setError("");
    const r = await fetch(`/api/bots/${botId}/chats`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatId: c.chatId, enabled: !c.enabled }),
    });
    if (!r.ok) { setError((await r.json().catch(() => ({}))).error || "Не удалось сохранить"); return; }
    load();
  };

  const seesAll = (c: CatcherChatRow) => c.isAdmin || !!data?.canReadAllGroups;

  return (
    <Section icon={Radar} title="Где ловит заявки">
      <InfoBox>
        <p className="font-medium text-[#444] mb-1">Как подключить чат</p>
        Добавьте {username ? <strong>@{username}</strong> : "бота"} в группу или чат и сделайте админом — тогда он видит все сообщения
        и запросы на вступление. Без прав админа он видит только обращения к себе, если в BotFather не выключить
        <strong> Bot Settings → Group Privacy</strong>. В группу бот ничего не пишет — пока в «Порядке в чате» не включить
        чистку рекламы или правила.
      </InfoBox>
      {data && (
        <p className={`text-[12px] ${data.canReadAllGroups ? "text-emerald-700" : "text-[#6e6e73]"}`}>
          Group Privacy: {data.canReadAllGroups ? "выключена — бот видит все сообщения в любом чате" : "включена — все сообщения видны только там, где бот админ"}
        </p>
      )}
      {error && <p role="alert" className="text-[12px] text-red-600">{error}</p>}
      {data && data.chats.length === 0 && (
        <p className="text-[12px] text-[#86868b]">Бота ещё не добавили ни в один чат</p>
      )}
      {data && data.chats.length > 0 && (
        <div className="divide-y divide-black/[0.05] rounded-xl border border-black/[0.06]">
          {data.chats.map(c => (
            <div key={c.chatId} className={`flex items-center gap-3 px-3 py-2.5 ${c.isActive ? "" : "opacity-50"}`}>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium text-[#111] truncate">{c.title}</p>
                <p className="text-[11px] text-[#6e6e73]">
                  {!c.isActive ? "бота убрали из чата"
                    : seesAll(c) ? "видит все сообщения" : "видит только обращения к себе — сделайте админом"}
                  {c.leads > 0 ? ` · заявок: ${c.leads}` : ""}
                </p>
              </div>
              {c.isActive && !seesAll(c) && <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />}
              <label className="flex items-center gap-1.5 text-[12px] text-[#3f3f44] shrink-0 cursor-pointer">
                <input type="checkbox" checked={c.enabled} disabled={!c.isActive} onChange={() => toggle(c)} />
                ловить
              </label>
              <button type="button" onClick={() => setOpen(open === c.chatId ? null : c.chatId)}
                className={`shrink-0 flex items-center gap-1 h-7 px-2 rounded-lg text-[12px] border ${
                  c.moderate || c.rules ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-black/10 text-[#3f3f44] hover:bg-black/[0.04]"}`}>
                <ShieldCheck className="h-3.5 w-3.5" />Порядок{c.incidentsWeek > 0 ? ` · ${c.incidentsWeek}` : ""}
              </button>
            </div>
          ))}
        </div>
      )}
      {open && data?.chats.find(c => c.chatId === open) && (() => {
        const c = data.chats.find(x => x.chatId === open)!;
        return (
          <div>
            <p className="text-[12px] font-medium text-[#3f3f44] mb-1.5">Порядок в чате «{c.title}»</p>
            <ChatModeration key={`${c.chatId}:${c.stopWords}:${c.rules}`} botId={botId} chat={c} onSaved={load} />
          </div>
        );
      })()}
      {data && <CatcherIncidents incidents={data.incidents} />}
    </Section>
  );
}

interface SheetStatus {
  configured: boolean; redirectUri: string; connected: boolean; email: string;
  sheetUrl: string; syncedAt: string | null; error: string; caught: number;
}

/**
 * Google Таблица заявок ловца: одна на всех ловцов. Панель сама создаёт её
 * в Диске подключённого аккаунта и дописывает заявки, как только их поймали
 */
function CatcherSheet() {
  const [st, setSt] = useState<SheetStatus | null>(null);
  const [busy, setBusy] = useState<"" | "connect" | "sync" | "recreate" | "off">("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/google");
    if (r.ok) setSt(await r.json());
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load(); }, [load]);

  // Итог входа в Google приходит в адресе — показываем и убираем из адреса
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const g = q.get("google");
    if (!g) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMsg(g === "ok" ? { ok: true, text: "Google подключён, таблица создана и заполнена" }
      : g === "connected" ? { ok: false, text: `Google подключён, но таблицу заполнить не удалось: ${q.get("reason") ?? ""}` }
      : { ok: false, text: q.get("reason") || "Не удалось подключить Google" });
    q.delete("google"); q.delete("reason");
    window.history.replaceState(null, "", `${window.location.pathname}${q.size ? `?${q}` : ""}`);
  }, []);

  const connect = async () => {
    setBusy("connect"); setMsg(null);
    const r = await fetch("/api/google", { method: "POST" });
    const d = await r.json().catch(() => ({}));
    if (r.ok && d.url) { window.location.href = d.url; return; }
    setBusy(""); setMsg({ ok: false, text: d.error || "Не удалось начать вход в Google" });
  };

  const sync = async (recreate = false) => {
    if (recreate && !await ask("Создать новую таблицу? Все заявки ловца выгрузятся в неё заново. Старая таблица останется в Диске.")) return;
    setBusy(recreate ? "recreate" : "sync"); setMsg(null);
    const r = await fetch("/api/google/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recreate }) });
    const d = await r.json().catch(() => ({}));
    setBusy("");
    if (d.status) setSt(d.status);
    if (!r.ok) { setMsg({ ok: false, text: d.error || "Не удалось обновить таблицу" }); return; }
    setMsg({ ok: true, text: d.skipped ? d.skipped : `Готово: новых строк — ${d.added}, обновлено — ${d.updated}` });
  };

  const disconnect = async () => {
    if (!await ask("Отключить Google? Новые заявки перестанут попадать в таблицу. Сама таблица останется в Диске.")) return;
    setBusy("off"); setMsg(null);
    const r = await fetch("/api/google", { method: "DELETE" });
    const d = await r.json().catch(() => ({}));
    setBusy("");
    if (r.ok) { setSt(d); setMsg({ ok: true, text: "Google отключён" }); }
    else setMsg({ ok: false, text: d.error || "Не удалось отключить" });
  };

  const fmt = (d: string) => new Date(d).toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

  return (
    <Section icon={Sheet} title="Google Таблица заявок">
      <InfoBox>
        Панель сама создаст таблицу «Квантум — заявки ловца» в вашем Google Диске и будет дописывать каждую пойманную заявку
        через несколько секунд после поимки: дата, имя, Telegram, чат, сообщение, почему это заявка, ссылка, этап воронки
        и ответственный. Этап и ответственный обновляются сами. Одна таблица на всех ловцов.
        Свои пометки ведите в столбцах правее «ID заявки» — их панель не трогает.
      </InfoBox>

      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-[12px] ${msg.ok ? "text-emerald-700" : "text-red-600"}`}>{msg.text}</p>}

      {st && !st.configured && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-[12px] text-[#5b4a1f] leading-relaxed">
          <p className="font-medium mb-1">Google ещё не настроен на сервере</p>
          Нужен OAuth-клиент Google (тип «Веб-приложение») с адресом перенаправления
          {st.redirectUri ? <> <code className="rounded bg-white/70 px-1">{st.redirectUri}</code></> : " …/api/google/callback"} и включёнными
          Google Sheets API и Google Drive API. Его ID и секрет записываются на сервере в GOOGLE_CLIENT_ID и GOOGLE_CLIENT_SECRET.
        </div>
      )}

      {st?.configured && !st.connected && (
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={connect} disabled={!!busy} className="h-9 rounded-xl">
            <Sheet className="h-3.5 w-3.5 mr-1.5" />{busy === "connect" ? "Открываем Google…" : "Подключить Google и создать таблицу"}
          </Button>
          <p className="text-[12px] text-[#6e6e73]">Доступ — только к файлам, которые создаст панель. Остальной Диск ей не виден.</p>
        </div>
      )}

      {st?.connected && (
        <div className="space-y-3">
          <div className="rounded-xl border border-black/[0.06] px-4 py-3 space-y-1">
            <p className="text-[13px] text-[#111]">Аккаунт Google: <strong>{st.email || "подключён"}</strong></p>
            {st.sheetUrl
              ? <a href={st.sheetUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[13px] font-medium text-[#111] underline underline-offset-4">
                  <ExternalLink className="h-3.5 w-3.5" />Открыть таблицу
                </a>
              : <p className="text-[12px] text-[#6e6e73]">Таблица ещё не создана — нажмите «Обновить сейчас»</p>}
            <p className="text-[12px] text-[#6e6e73]">
              Заявок от ловца: {st.caught}{st.syncedAt ? ` · обновлено ${fmt(st.syncedAt)}` : ""}
            </p>
            {st.error && <p className="text-[12px] text-red-600 flex items-start gap-1.5"><AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />{st.error}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => sync(false)} disabled={!!busy} className="h-8 rounded-xl text-[12px]">
              <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${busy === "sync" ? "animate-spin" : ""}`} />Обновить сейчас
            </Button>
            <Button variant="outline" onClick={() => sync(true)} disabled={!!busy} className="h-8 rounded-xl text-[12px]">
              {busy === "recreate" ? "Создаём…" : "Создать новую таблицу"}
            </Button>
            <Button variant="outline" onClick={disconnect} disabled={!!busy} className="h-8 rounded-xl text-[12px] text-red-600">
              {busy === "off" ? "Отключаем…" : "Отключить Google"}
            </Button>
          </div>
        </div>
      )}
    </Section>
  );
}
