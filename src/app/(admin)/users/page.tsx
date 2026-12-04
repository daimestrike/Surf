"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCards } from "@/components/admin/pipeline/card-provider";
import { SquareKanban, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InviteLink } from "@/components/ui/invite-link";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { MembershipBadge } from "@/components/ui/membership-badge";
import { ResidentBadge, ModeratorBadge } from "@/components/ui/resident-badge";
import { UserForm, userFormValues, emptyUserForm, reasonOf, type UserFormValues } from "@/components/admin/user-form";
import { QuickAddResident } from "@/components/admin/quick-add-resident";
import { membershipState, formatUntil, daysLeft, days } from "@/lib/membership";
import {
  residentState, membershipFilterState, tracksMembership, canToggleAccess, isPaying,
  STATE_INFO, STATE_ORDER, IN_CLUB, type ResidentState,
} from "@/lib/resident-state";
import { Plus, Search, Edit2, Trash2, X, Check, Users, FileSpreadsheet, Download, Ban, UserCheck, Briefcase, Link2, Shield, MoreHorizontal, SlidersHorizontal } from "lucide-react";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { formatDate } from "@/lib/utils";

/** Фильтр «Кто»: все, платящие, все в клубе, одно состояние или модераторы */
type Who = "all" | "paying" | "in_club" | "moderators" | ResidentState;
const WHO_VALUES: readonly Who[] = ["all", "paying", "in_club", "moderators", ...STATE_ORDER];

/** Вкладки над списком — самые частые значения «Кто». Остальные — в «Фильтрах» */
const TABS: ReadonlyArray<readonly [Who, string, "warn" | undefined]> = [
  ["paying", "Платят", undefined],
  ["in_club", "В клубе", undefined],
  ["invited", "Не вошли в бот", "warn"],
  ["all", "Все карточки", undefined],
];
import { PageHelp } from "@/components/ui/page-help";
import { eventActivity, INACTIVE_AFTER_DAYS } from "@/lib/event-activity";
import { InactiveBadge } from "@/components/admin/inactive-badge";
import { BulkBar, SelectBox } from "@/components/admin/users-bulk";
import { notify, ask } from "@/components/ui/feedback";
import { PageIcon } from "@/components/admin/page-icon";

interface JoinRequest {
  id: string;
  telegramId: string;
  username: string | null;
  firstName: string;
  lastName: string | null;
  phone: string | null;
  createdAt: string;
}

interface PlanItem {
  person: {
    row: number; firstName: string; lastName: string | null;
    phone: string | null; username: string | null; mmGroup: string | null;
    notes: string[];
  };
  decision: "create" | "update" | "conflict";
  matchId?: string;
  matchName?: string;
  matchedBy?: "telegramId" | "phone" | "username" | "name";
  changes?: string[];
}

interface Preview {
  items: PlanItem[];
  counts: { create: number; update: number; conflict: number };
  collapsed: Array<{ name: string; rows: number[] }>;
  skipped: Array<{ row: number; text: string; reason: string }>;
  sheetUsed: string;
  sheetsSeen: string[];
  columnMap: Record<string, string>;
}

interface User {
  // Пусто, пока резидент не подтвердил себя в боте
  id: string; telegramId: string | null; username: string | null;
  inviteCode: string | null;
  firstName: string; lastName: string | null; phone: string | null;
  status: string; createdAt: string;
  isStaff: boolean;
  isModerator: boolean;
  stage: string;
  paidUntil: string | null;
  bizField: string | null; bizDescription: string | null; about: string | null; internalNote: string | null;
  joinedAt: string | null;
  registrations: Array<{ event: { title: string; date: string }; status: string; attended: boolean | null }>;
  payments: Array<{ amount: number; status: string }>;
}

/**
 * Один фильтр — выпадающим списком, чтобы все четыре встали в одну строку.
 *
 * Рядами кнопок они занимали пол-экрана до самого списка резидентов. Подпись
 * («Анкета», «Статус») остаётся видна и когда фильтр не выбран: без неё три
 * списка выглядели бы одинаковыми «Все», и было бы не понять, что где.
 *
 * Выбранный фильтр подсвечен — иначе на строке из четырёх одинаковых полей
 * не видно, что список уже чем-то сужен.
 */
function FilterSelect<T extends string>({ label, value, onChange, options }: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  /** [значение, подпись, сколько останется если выбрать. null — вариант «любой»] */
  options: ReadonlyArray<readonly [T, string, number | null]>;
}) {
  const on = value !== options[0][0];

  return (
    <label
      className={`group flex items-center gap-1.5 rounded-lg pl-2.5 pr-1.5 py-1.5 border transition-colors cursor-pointer ${
        on
          ? "border-[#1d1d1f]/25 bg-white"
          : "border-black/[0.08] bg-black/[0.02] hover:bg-black/[0.04]"
      }`}
    >
      <span className={`text-[11px] shrink-0 ${on ? "text-[#6e6e73]" : "text-[#86868b]"}`}>
        {label}
      </span>
      <select
        value={value}
        onChange={e => onChange(e.target.value as T)}
        className={`bg-transparent text-[12px] font-medium outline-none cursor-pointer pr-0.5 ${
          on ? "text-[#1d1d1f]" : "text-[#545458]"
        }`}
      >
        {options.map(([key, text, count]) => (
          // Пустой вариант оставляем видимым, но выбрать его нельзя: пустой
          // список ничего не объясняет, а число рядом уже сказало, что там ноль
          <option key={key} value={key} disabled={count === 0 && key !== value}>
            {count === null ? text : `${text} · ${count}`}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Порядок в списке: спорные первыми — их и надо посмотреть */
const rank = (d: string) => (d === "conflict" ? 0 : d === "create" ? 1 : 2);

const byLabel = (by?: string) =>
  by === "phone" ? "телефону" : by === "username" ? "нику" : by === "telegramId" ? "Telegram ID" : "имени";

function Stat({ n, label, tone }: { n: number; label: string; tone: string }) {
  return (
    <span className={`px-2.5 py-1 rounded-lg text-[12px] font-medium ${tone}`}>
      {n} {label}
    </span>
  );
}

/**
 * Шапка: заголовок и одна главная кнопка. Раньше рядом стояли ещё четыре —
 * ссылка в клуб, экспорт, импорт, добавить, — и на телефоне «Добавить»
 * уезжала за край экрана. Редкие действия теперь в меню «⋯».
 */
function PageHeader({ onImport, onExport, importing, fileRef, onCreate, hasClubLink, linkOpen, onToggleLink }: {
  importing: boolean; fileRef: React.RefObject<HTMLInputElement | null>;
  onImport: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onExport: () => void; onCreate: () => void;
  hasClubLink: boolean; linkOpen: boolean; onToggleLink: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-2.5 min-w-0">
        <PageIcon />
        <h1 className="page-title">Резиденты</h1>
        <PageHelp
          title="Резиденты"
          description="Управление участниками бизнес-клуба. Здесь хранится база всех резидентов, их контакты и статусы."
          sections={[
            { icon: "💳", title: "Сколько резидентов", body: "Резидент — тот, у кого членство оплачено на сегодня (в том числе истекающее). Вкладки над списком: «Платят», «В клубе» (все, кто не вышел), «Не вошли в бот» (нужно отправить ссылку) и «Все карточки»." },
            { icon: "👤", title: "Добавить резидента", body: "Нажмите «Добавить»: достаточно имени и одного контакта — телефона или @ника. Там же сразу выберите тариф и группу, а для новичка запустится внедрение. Анкету и юрлицо можно дописать в карточке позже." },
            { icon: "📥", title: "Импорт и экспорт", body: "В меню «⋯» рядом с «Добавить». Загрузите рабочий файл как есть — нужный лист и колонки система найдёт сама и перед записью покажет, кого заведёт и кого дополнит. Там же — выгрузка базы в Excel и общая ссылка в клуб." },
            { icon: "✏️", title: "Действия с человеком", body: "Клик по строке открывает карточку. Кнопка «⋯» в строке — правка, модератор, сотрудник, доступ к боту и удаление." },
            { icon: "🏷️", title: "Кто есть кто", body: "У каждого человека одно состояние: «В клубе», «Внедрение», «Не вошёл в бот», «Доступ закрыт» (бот ему не отвечает, но из клуба он не выходил), «Вышел из клуба» или «Сотрудник». Точнее отобрать — кнопкой «Фильтры» рядом с поиском." },
          ]}
        />
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" onChange={onImport} className="hidden" />
        <Menu
          trigger={
            <Button variant="outline" size="icon" className="h-9 w-9" title="Импорт, экспорт, ссылка в клуб" disabled={importing}>
              {importing
                ? <div className="w-3.5 h-3.5 rounded-full border-2 border-current border-t-transparent animate-spin" />
                : <MoreHorizontal className="h-4 w-4" />}
            </Button>
          }
        >
          <MenuItem icon={FileSpreadsheet} onSelect={() => fileRef.current?.click()} hint="Покажет, что изменится, до записи">
            Загрузить из Excel
          </MenuItem>
          <MenuItem icon={Download} onSelect={onExport}>Скачать базу в Excel</MenuItem>
          {hasClubLink && <>
            <MenuSeparator />
            <MenuItem icon={Link2} onSelect={onToggleLink} hint="Одна ссылка для всех — бот найдёт человека по телефону">
              {linkOpen ? "Скрыть ссылку в клуб" : "Общая ссылка в клуб"}
            </MenuItem>
          </>}
        </Menu>
        <Button onClick={onCreate}>
          <Plus className="h-4 w-4" />Добавить
        </Button>
      </div>
    </div>
  );
}

/** Ник или телефон — то, по чему с человеком связываются */
const contactOf = (u: User) => (u.username ? `@${u.username}` : u.phone) || "";

/** Кружок с инициалами. Зелёная точка — платит: главное, что про человека надо знать */
function Avatar({ u }: { u: User }) {
  return (
    <div className="relative w-9 h-9 rounded-full bg-black/[0.06] flex items-center justify-center text-[12px] font-semibold text-[#3a3a3c] shrink-0">
      {u.firstName[0]}{u.lastName?.[0] || ""}
      {isPaying(u) && <span title="Членство оплачено" className="absolute -right-0.5 -bottom-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white" />}
    </div>
  );
}

/**
 * Членство словами, а не значком: «до 12.03.2027», «осталось 5 дней»,
 * «просрочено». У сотрудника и вышедшего срока нет — там прочерк, а не
 * красное «просрочено», которое читалось бы как долг.
 */
function MembershipCell({ u }: { u: User }) {
  if (!tracksMembership(u)) return <span className="text-[12px] text-[#a1a1a6]">{u.isStaff ? "не нужно" : "—"}</span>;
  const state = membershipState(u.paidUntil);
  if (state === "none" || !u.paidUntil) return <span className="text-[12px] text-[#86868b]">не заведено</span>;
  const left = daysLeft(u.paidUntil);
  return (
    <div className="leading-tight">
      <p className={`text-[12px] font-medium ${state === "expired" ? "text-red-600" : state === "expiring" ? "text-amber-700" : "text-[#1d1d1f]"}`}>
        {state === "expired" ? "просрочено" : `до ${formatUntil(u.paidUntil)}`}
      </p>
      <p className="text-[11px] text-[#86868b]">
        {state === "expired" ? `с ${formatUntil(u.paidUntil)}` : state === "expiring" ? (left === 0 ? "последний день" : `осталось ${days(left)}`) : "оплачено"}
      </p>
    </div>
  );
}

/** Вкладка-счётчик над списком: главный вопрос «кого показать» — одним нажатием */
function Tab({ on, onClick, label, n, tone }: { on: boolean; onClick: () => void; label: string; n: number; tone?: "warn" }) {
  return (
    <button
      onClick={onClick}
      className={`shrink-0 flex items-baseline gap-1.5 rounded-xl px-3 py-2 text-[13px] transition-colors ${
        on ? "bg-[#111] text-white" : "text-[#545458] hover:bg-black/[0.05] hover:text-[#111]"
      }`}
    >
      <span className="font-medium">{label}</span>
      <span className={`tabular-nums text-[12px] ${on ? "text-white/60" : tone === "warn" && n > 0 ? "text-amber-600" : "text-[#86868b]"}`}>{n}</span>
    </button>
  );
}

export default function UsersPage() {
  const router = useRouter();
  const params = useSearchParams();
  const [search, setSearch] = useState(() => params.get("q") ?? "");
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  // ?add=1 — пришли по отсылке «Добавить резидента» из задачи
  const [adding, setAdding] = useState(() => params.get("add") === "1");
  const [editing, setEditing] = useState<User | null>(null);
  const [form, setForm] = useState<UserFormValues>(emptyUserForm);
  const [importResult, setImportResult] = useState<{ created: number; updated: number; skipped: number; errors?: string[] } | null>(null);
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [choices, setChoices] = useState<Record<number, "create" | "update" | "skip">>({});
  const [applying, setApplying] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [requests, setRequests] = useState<JoinRequest[]>([]);
  const [clubLink, setClubLink] = useState("");
  const [linkOpen, setLinkOpen] = useState(false);
  const [deciding, setDeciding] = useState<string | null>(null);

  const [allUsers, setAllUsers] = useState<User[]>([]);
  /** Отмеченные галочками — для массовых действий. Действуют только на видимых в списке */
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  /** Анкета заполнена, если есть хотя бы направление или рассказ о резиденте */
  const hasProfile = (u: User) => !!(u.bizField || u.about || u.bizDescription);

  /*
   * Фильтры живут в адресной строке, а не только в памяти. Раньше открыл
   * карточку резидента, вернулся — и всё сброшено: карточка на отдельной
   * странице, список при возврате монтируется заново. Теперь состояние в URL:
   * его переживает и переход, и кнопка «назад», и обновление страницы.
   */
  const pick = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
    const v = params.get(key);
    return allowed.includes(v as T) ? (v as T) : fallback;
  };

  const [profileFilter, setProfileFilter] = useState<"all" | "filled" | "empty">(
    () => pick("profile", ["all", "filled", "empty"] as const, "all"));
  /** Кого надо позвать продлиться — главный денежный список в этом разделе */
  const [dueFilter, setDueFilter] = useState<"all" | "active" | "expiring" | "expired" | "none">(
    () => pick("due", ["all", "active", "expiring", "expired", "none"] as const, "all"));
  /*
   * «Кто» — одно состояние человека вместо двух фильтров «Статус» и «Роль».
   * Раньше «В боте» в фильтре, «Активен» в карточке и «В клубе» на доске
   * означали разное, а вышедший резидент считался заблокированным
   */
  const [whoFilter, setWhoFilter] = useState<Who>(() => pick("who", WHO_VALUES, "all"));
  /** Кто не ходит на мероприятия — список для менеджеров: кого позвать лично */
  const [eventsFilter, setEventsFilter] = useState<"all" | "inactive">(
    () => pick("events", ["all", "inactive"] as const, "all"));

  // Записываем в адрес только ненулевые фильтры — чистый /users остаётся чистым.
  // replace, а не push: каждый щелчок по фильтру не должен плодить записи в истории
  useEffect(() => {
    const q = new URLSearchParams();
    if (profileFilter !== "all") q.set("profile", profileFilter);
    if (dueFilter !== "all") q.set("due", dueFilter);
    if (whoFilter !== "all") q.set("who", whoFilter);
    if (eventsFilter !== "all") q.set("events", eventsFilter);
    if (search.trim()) q.set("q", search.trim());
    const next = q.toString();
    if (next !== params.toString()) router.replace(next ? `/users?${next}` : "/users", { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileFilter, dueFilter, whoFilter, eventsFilter, search]);

  /** Адрес списка с текущими фильтрами — карточка вернёт сюда, а не на голый /users */
  const backHere = () => {
    const q = params.toString();
    return q ? `/users?${q}` : "/users";
  };

  type Filters = {
    profile: typeof profileFilter; due: typeof dueFilter;
    who: Who; events: typeof eventsFilter; q: string;
  };
  const current: Filters = { profile: profileFilter, due: dueFilter, who: whoFilter, events: eventsFilter, q: search };

  /**
   * Один предикат на всё: и список, и счётчики на кнопках считаются им же.
   * Раньше отбор жил в одном месте, а числа на кнопках — в другом, и они
   * разъезжались, стоило включить любой фильтр.
   */
  const matches = (u: User, f: Filters) => {
    if (f.profile === "filled" && !hasProfile(u)) return false;
    if (f.profile === "empty" && hasProfile(u)) return false;
    // Срок членства есть только у тех, кто в клубе: сотрудник и вышедший не
    // попадают ни в «Просрочено», ни в «Не заведено»
    if (f.due !== "all" && membershipFilterState(u) !== f.due) return false;
    if (f.events === "inactive" && !eventActivity(u).inactive) return false;
    if (f.who === "moderators") {
      if (!u.isModerator) return false;
    } else if (f.who === "paying") {
      if (!isPaying(u)) return false;
    } else if (f.who !== "all") {
      const state = residentState(u);
      if (f.who === "in_club" ? !IN_CLUB.includes(state) : state !== f.who) return false;
    }

    const q = f.q.trim().toLowerCase();
    if (!q) return true;
    return (
      `${u.firstName} ${u.lastName || ""}`.toLowerCase().includes(q) ||
      (u.username || "").toLowerCase().includes(q) ||
      (u.telegramId || "").includes(q) ||
      (u.phone || "").includes(q) ||
      (u.bizField || "").toLowerCase().includes(q)
    );
  };

  /**
   * Число на кнопке — сколько людей останется, если нажать именно её.
   * Свою же группу из отбора исключаем: иначе «Сотрудники» всегда показывали бы
   * единицу независимо от того, что выбрано в других группах.
   */
  const countIf = (group: keyof Filters, value: string) =>
    allUsers.filter(u => matches(u, { ...current, [group]: value })).length;

  /** Сколько тонких фильтров включено помимо вкладки — число на кнопке «Фильтры» */
  const extraFilters = [profileFilter !== "all", dueFilter !== "all", eventsFilter !== "all", !TABS.some(([k]) => k === whoFilter)].filter(Boolean).length;
  // Включённый по ссылке фильтр должен быть виден, иначе непонятно, почему список короткий
  const [filtersOpen, setFiltersOpen] = useState(() => extraFilters > 0);
  const anyFilter = profileFilter !== "all" || dueFilter !== "all" || whoFilter !== "all" || eventsFilter !== "all";
  const resetFilters = () => {
    setProfileFilter("all"); setDueFilter("all"); setWhoFilter("all"); setEventsFilter("all");
  };

  /*
   * Спиннер — только при первой загрузке. Раньше каждое перечитывание
   * (после блокировки, отметки «сотрудник») заменяло список спиннером:
   * страница схлопывалась, и прокрутка улетала наверх
   */
  const load = async () => {
    const [usersRes, joinRes] = await Promise.all([
      fetch(`/api/users`),
      fetch(`/api/join-requests`),
    ]);
    const data = await usersRes.json();
    setAllUsers(data);

    if (joinRes.ok) {
      const join = await joinRes.json();
      setRequests(join.requests ?? []);
      setClubLink(join.clubLink ?? "");
    }
    setLoading(false);
  };

  /** Решение по заявке: «Впустить» уже знает настоящий Telegram ID */
  const decideRequest = async (id: string, action: "approve" | "reject") => {
    setDeciding(id);
    const res = await fetch(`/api/join-requests/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    setDeciding(null);
    if (!res.ok) { notify(await reasonOf(res)); return; }
    const data = await res.json().catch(() => null);
    // Впустили, но сообщение с кнопкой «Запустить бота» не дошло — человек
    // об этом не узнает, если менеджер не напишет ему сам
    if (data?.notified === false) {
      notify(`Доступ открыт, но сообщение человеку не дошло: ${data.notifyError ?? "причина неизвестна"}.\n\nНапишите ему сами, чтобы он открыл бота и нажал /start.`);
    }
    await load();
  };

  // Перечитываем и после действий в карточке воронки: этап или группа могли смениться
  const { version, openCard } = useCards();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [version]);

  // Список считается прямо из фильтров, без копии в состоянии: копия
  // обновлялась эффектом и на один кадр отставала от фильтров.
  // Сначала те, с кем идёт работа, внизу — вышедшие. Внутри группы порядок
  // с сервера: новые карточки сверху. sort стабилен, его и хватает
  const order = (u: User) => STATE_ORDER.indexOf(residentState(u));
  const users = allUsers.filter(u => matches(u, current)).sort((a, b) => order(a) - order(b));
  const selected = users.filter(u => selectedIds.has(u.id));
  const toggleOne = (id: string, on: boolean) => setSelectedIds(prev => {
    const next = new Set(prev);
    if (on) next.add(id); else next.delete(id);
    return next;
  });
  const selectAllVisible = (on: boolean) => setSelectedIds(on ? new Set(users.map(u => u.id)) : new Set());

  const openCreate = () => setAdding(true);
  const openEdit = (u: User) => {
    setEditing(u);
    setForm(userFormValues(u as unknown as Record<string, string | boolean | null>));
    setShowForm(true);
  };

  /**
   * Правка одной карточки из списка. Строка обновляется на месте ответом
   * сервера — список не перечитывается, и прокрутка остаётся, где была
   */
  const patchUser = async (u: User, data: Record<string, unknown>, failText: string) => {
    const res = await fetch(`/api/users/${u.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) { notify(`${failText}\n\n${await reasonOf(res)}`); return false; }
    const fresh = await res.json().catch(() => null);
    setAllUsers(list => list.map(x => (x.id === u.id ? { ...x, ...(fresh ?? data) } : x)));
    return true;
  };

  const setStatus = (u: User, status: "active" | "blocked") =>
    patchUser(u, { status }, "Не удалось изменить статус");

  /** Отметка «сотрудник» в один клик — открывать форму ради галочки незачем */
  const toggleStaff = async (u: User) => {
    // Щелчок мимо раньше молча убирал человека из резидентов и из напоминаний
    // о продлении — спрашиваем, что именно произойдёт
    const name = `${u.firstName} ${u.lastName || ""}`.trim();
    if (!await ask(u.isStaff
      ? `Снять с «${name}» отметку «сотрудник»? Карточка снова станет резидентской: появится срок членства и напоминания о продлении.`
      : `Отметить «${name}» как сотрудника клуба? Членство с него не спрашивается: он пропадёт из напоминаний о продлении и сводок.`)) return;
    await patchUser(u, { isStaff: !u.isStaff }, "Не удалось изменить отметку");
  };

  const handleDelete = async (u: User) => {
    const name = `${u.firstName} ${u.lastName || ""}`.trim();
    if (!await ask(`Удалить карточку «${name}»?`)) return;

    const res = await fetch(`/api/users/${u.id}`, { method: "DELETE" });
    if (res.ok) { load(); return; }

    const data = await res.json().catch(() => null);

    // За резидентом есть история — предлагаем блокировку вместо удаления
    if (res.status === 409 && data?.history) {
      const h = data.history;
      const parts = [
        h.dialogs ? `сообщений в диалогах: ${h.dialogs}` : "",
        h.registrations ? `записей на мероприятия: ${h.registrations}` : "",
        h.payments ? `платежей: ${h.payments}` : "",
        h.profile ? "анкета нетворкинга" : "",
      ].filter(Boolean).join(", ");

      if (!data.canBlock) { notify(`«${name}» удалить нельзя (${parts}). Доступ к боту уже закрыт.`); return; }
      if (!await ask(
        `«${name}» удалить нельзя — потеряется история (${parts}).\n\n` +
        `Закрыть доступ к боту вместо удаления? Бот перестанет отвечать человеку, история сохранится.\n\n` +
        `Если человек ушёл из клуба — лучше переведите его в «Вышел» на карточке и укажите причину.`
      )) return;

      await setStatus(u, "blocked");
      return;
    }

    notify(`Не удалось удалить\n\n${data?.error ?? `HTTP ${res.status}`}`);
  };

  /**
   * Файл сначала разбираем и показываем, что произойдёт, — и только после
   * подтверждения пишем в базу. Раньше импорт писал сразу: на рабочей таблице,
   * где заголовки разделов идут вперемешку с людьми, ошибку было видно только
   * по испорченным карточкам.
   */
  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    setImportFile(file);
    await previewSheet(file);
    e.target.value = "";
  };

  /** Разбор книги. Лист не указан — система выберет сама по составу колонок */
  const previewSheet = async (file: File, sheet?: string) => {
    setImporting(true); setImportResult(null);
    try {
      const fd = new FormData(); fd.append("file", file);
      if (sheet) fd.append("sheet", sheet);
      const r = await fetch("/api/users/import/preview", { method: "POST", body: fd });
      const data = await r.json().catch(() => null);
      if (!r.ok) { notify(`Не удалось разобрать файл\n\n${data?.error ?? `HTTP ${r.status}`}`); return; }
      setPreview(data);
      // Спорные — те, что совпали только по имени. Их менеджер решает сам,
      // но по умолчанию считаем тем же человеком: заводить второго тёзку
      // при повторной загрузке того же файла было бы хуже
      setChoices(Object.fromEntries(
        (data.items as PlanItem[]).map((it, i) => [i, it.decision === "conflict" ? "update" : it.decision])
      ));
    } finally {
      // Без finally кнопка навсегда залипала в состоянии «Импорт…»
      setImporting(false);
    }
  };

  const applyImport = async () => {
    if (!preview) return;
    setApplying(true);
    try {
      const items = preview.items.map((it, i) => ({
        action: choices[i] ?? it.decision,
        matchId: it.matchId,
        person: it.person,
      }));
      const r = await fetch("/api/users/import/apply", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items }),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok) { notify(`Импорт не выполнен\n\n${data?.error ?? `HTTP ${r.status}`}`); return; }
      setPreview(null);
      setImportResult(data);
      load();
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader importing={importing} fileRef={fileRef} onImport={handleImport} onExport={() => { window.location.href = "/api/users/export"; }} onCreate={openCreate}
        hasClubLink={!!clubLink} linkOpen={linkOpen} onToggleLink={() => setLinkOpen(v => !v)} />

      {importResult && (
        <div className="bg-emerald-50 border border-emerald-100 rounded-xl px-3 py-2 text-[12px] text-emerald-700 space-y-1">
          <div className="flex items-center gap-2">
            <Check className="h-3.5 w-3.5 shrink-0" />
            Добавлено {importResult.created}, обновлено {importResult.updated}, пропущено {importResult.skipped}
            <button onClick={() => setImportResult(null)} className="ml-auto"><X className="h-3.5 w-3.5" /></button>
          </div>
          {/* Раньше причины пропуска строк никуда не выводились */}
          {!!importResult.errors?.length && (
            <ul className="text-[11px] text-amber-700 space-y-0.5 pl-5 list-disc">
              {importResult.errors.slice(0, 8).map((err, i) => <li key={i}>{err}</li>)}
              {importResult.errors.length > 8 && <li>…и ещё {importResult.errors.length - 8}</li>}
            </ul>
          )}
        </div>
      )}

      {/*
        Вкладки — главный вопрос «кого показать», с числами. Они же заменили
        строку «1 резидент платит · в клубе 57 · всего 58» под заголовком:
        числа те же, но по ним можно нажать. Первая — платящие: это и есть
        резиденты клуба
      */}
      <div className="flex gap-1 overflow-x-auto -mx-1 px-1 pb-0.5">
        {TABS.map(([key, label, tone]) => (
          <Tab key={key} on={whoFilter === key} onClick={() => setWhoFilter(key)} label={label} n={countIf("who", key)} tone={tone} />
        ))}
      </div>

      {/* Поиск и фильтры одной строкой. Тонкие фильтры свёрнуты: нужны редко,
          а три одинаковых выпадающих списка на виду сбивали с толку */}
      <div className="space-y-2">
        <div className="flex gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#86868b]" />
            <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Имя, телефон, ник или направление" className="pl-8" />
          </div>
          <Button variant={filtersOpen || extraFilters > 0 ? "secondary" : "outline"} onClick={() => setFiltersOpen(v => !v)} className="shrink-0">
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Фильтры</span>
            {extraFilters > 0 && <span className="rounded-full bg-[#111] text-white text-[10px] min-w-4 h-4 px-1 flex items-center justify-center">{extraFilters}</span>}
          </Button>
        </div>

        {filtersOpen && (
          <div className="flex flex-wrap items-center gap-2">
            {/* Кто это для клуба — подробно: модераторы, сотрудники, вышедшие.
                Раньше на это отвечали два фильтра, «Статус» и «Роль», и
                вышедший резидент числился «заблокированным» */}
            <FilterSelect
              label="Кто"
              value={whoFilter}
              onChange={setWhoFilter}
              options={[
                ["all", "Все", null],
                ["paying", "Платят за членство", countIf("who", "paying")],
                ["in_club", "Все в клубе", countIf("who", "in_club")],
                ["moderators", "Модераторы", countIf("who", "moderators")],
                ...STATE_ORDER.map(st => [st, STATE_INFO[st].plural, countIf("who", st)] as const),
              ]}
            />

            {/* Кого звать продлеваться. Только среди тех, кто в клубе: у сотрудника
                членства нет, а у вышедшего «просрочено» — не долг */}
            <FilterSelect
              label="Членство"
              value={dueFilter}
              onChange={setDueFilter}
              options={[
                ["all", "Любое", null],
                // Раньше этого пункта не было, и люди с действующим членством
                // не попадали ни в один вариант: 0 + 0 + 70 из 72
                ["active", "Действует", countIf("due", "active")],
                ["expiring", "Истекает", countIf("due", "expiring")],
                ["expired", "Просрочено", countIf("due", "expired")],
                ["none", "Не заведено", countIf("due", "none")],
              ]}
            />

            <FilterSelect
              label="Анкета"
              value={profileFilter}
              onChange={setProfileFilter}
              options={[
                ["all", "Любая", null],
                ["filled", "Заполнена", countIf("profile", "filled")],
                ["empty", "Пустая", countIf("profile", "empty")],
              ]}
            />

            <FilterSelect
              label="Мероприятия"
              value={eventsFilter}
              onChange={setEventsFilter}
              options={[
                ["all", "Любые", null],
                ["inactive", `Не ходят ${INACTIVE_AFTER_DAYS}+ дней`, countIf("events", "inactive")],
              ]}
            />

            {anyFilter && (
              <button
                onClick={resetFilters}
                className="flex items-center gap-1 text-[12px] text-[#6e6e73] hover:text-[#1d1d1f] transition-colors px-1"
              >
                <X className="h-3 w-3" />Сбросить
              </button>
            )}
          </div>
        )}
      </div>

      {/*
        Предпросмотр импорта. Ради него всё и затевалось: рабочая таблица
        приезжает с заголовками разделов, повторами и пустыми ячейками, и
        решение по спорным строкам должен принимать человек, а не догадка.
      */}
      {preview && (
        <Modal open onClose={() => { setPreview(null); setImportFile(null); }} title="Что будет импортировано" width="lg">
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Stat n={preview.counts.create} label="завести" tone="bg-emerald-50 text-emerald-800" />
              <Stat n={preview.counts.update} label="дополнить" tone="bg-blue-50 text-blue-800" />
              {preview.counts.conflict > 0 && (
                <Stat n={preview.counts.conflict} label="совпали по имени" tone="bg-amber-50 text-amber-900" />
              )}
              {preview.skipped.length > 0 && (
                <Stat n={preview.skipped.length} label="не люди" tone="bg-black/[0.04] text-[#545458]" />
              )}
            </div>

            {/* Лист выбирает менеджер: в рабочей книге нужные данные лежат
                не первым листом, и угадывать за него неправильно */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] text-[#6e6e73] shrink-0">Лист:</span>
              <select
                value={preview.sheetUsed}
                disabled={importing || !importFile}
                onChange={e => importFile && previewSheet(importFile, e.target.value)}
                className="h-8 rounded-[10px] border border-black/10 bg-white px-2 text-[12px] text-[#1d1d1f] outline-none max-w-full"
              >
                {preview.sheetsSeen.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
              {importing && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#86868b]" />}
            </div>

            <p className="text-[12px] text-[#6e6e73]">
              Колонки: {Object.entries(preview.columnMap).map(([, name]) => name).join(", ") || "не распознаны"}
            </p>

            {preview.collapsed.length > 0 && (
              <div className="rounded-xl bg-black/[0.03] px-3 py-2 text-[12px] text-[#545458]">
                Повторы внутри файла склеены: {preview.collapsed.map(c => `${c.name} (строки ${c.rows.join(", ")})`).join("; ")}
              </div>
            )}

            {/* Спорные — наверх: именно их и надо посмотреть глазами */}
            <div className="max-h-[46vh] overflow-y-auto rounded-xl border border-black/[0.07] divide-y divide-black/[0.04]">
              {preview.items
                .map((it, i) => ({ it, i }))
                .sort((a, b) => rank(a.it.decision) - rank(b.it.decision))
                .map(({ it, i }) => (
                  <div key={i} className="flex items-start gap-2 px-3 py-2">
                    <div className="flex-1 min-w-0">
                      <p className="text-[13px] text-[#111]">
                        {it.person.firstName} {it.person.lastName ?? ""}
                        <span className="text-[#a1a1a6] ml-1.5">стр. {it.person.row}</span>
                      </p>
                      <p className="text-[11px] text-[#6e6e73] truncate">
                        {[it.person.phone, it.person.username && `@${it.person.username}`, it.person.mmGroup]
                          .filter(Boolean).join(" · ") || "без контактов"}
                      </p>

                      {it.decision !== "create" && (
                        <p className={`text-[11px] mt-0.5 ${it.decision === "conflict" ? "text-amber-700" : "text-[#6e6e73]"}`}>
                          {it.decision === "conflict" ? "Совпал только по имени" : `Найден по ${byLabel(it.matchedBy)}`}
                          {": "}{it.matchName}
                          {it.changes?.length ? ` — допишем: ${it.changes.join(", ")}` : " — дописывать нечего"}
                        </p>
                      )}

                      {it.person.notes.map((n, k) => (
                        <p key={k} className="text-[11px] text-amber-700 mt-0.5">{n}</p>
                      ))}
                    </div>

                    <select
                      value={choices[i] ?? it.decision}
                      onChange={e => setChoices(c => ({ ...c, [i]: e.target.value as "create" | "update" | "skip" }))}
                      className="shrink-0 text-[12px] rounded-lg border border-black/[0.1] bg-white px-1.5 py-1 outline-none"
                    >
                      {it.matchId && <option value="update">дополнить</option>}
                      <option value="create">завести нового</option>
                      <option value="skip">пропустить</option>
                    </select>
                  </div>
                ))}
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => { setPreview(null); setImportFile(null); }}>Отмена</Button>
              <Button onClick={applyImport} disabled={applying}>
                {applying ? "Импортируем…" : "Импортировать"}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Новый человек — короткой формой: имя, контакт, тариф, группа. Всё
          остальное дописывают в карточке, она открывается сразу после добавления */}
      <Modal open={adding} onClose={() => setAdding(false)} title="Новый резидент">
        {adding && (
          <QuickAddResident
            onCancel={() => setAdding(false)}
            onCreated={u => { setAdding(false); router.push(`/users/${u.id}?from=${encodeURIComponent(backHere())}`); }}
          />
        )}
      </Modal>

      {/* Окном, а не сверху страницы: резидентов десятки, и ради правки одного
          из конца списка пришлось бы каждый раз листать наверх */}
      <Modal
        open={showForm}
        onClose={() => setShowForm(false)}
        title="Редактировать резидента"
        width="lg"
      >
        <UserForm
          userId={editing?.id}
          initial={form}
          onCancel={() => setShowForm(false)}
          onSaved={() => { setShowForm(false); load(); }}
        />
      </Modal>

      {/* Заявки на доступ: ID уже настоящий, менеджеру достаточно нажать «Впустить» */}
      {requests.length > 0 && (
        <div className="bg-amber-50/60 border border-amber-200 rounded-2xl p-4 space-y-2">
          <p className="text-[13px] font-semibold text-[#111]">
            Заявки на доступ <span className="text-amber-700">· {requests.length}</span>
          </p>
          <p className="text-[11px] text-[#8a7550]">
            Эти люди написали боту. Telegram ID уже известен — вводить ничего не нужно.
          </p>
          {requests.map(r => (
            <div key={r.id} className="flex items-center gap-3 bg-white/70 rounded-[10px] px-3 py-2">
              <div className="flex-1 min-w-0">
                <p className="text-[13px] font-medium text-[#111] truncate">
                  {r.firstName} {r.lastName || ""}
                  {r.username && <span className="text-[#6e6e73] font-normal"> @{r.username}</span>}
                </p>
                <p className="text-[11px] text-[#6e6e73]">
                  {r.phone ? `${r.phone} · ` : ""}TG: {r.telegramId} · {formatDate(r.createdAt)}
                </p>
              </div>
              <button
                onClick={() => decideRequest(r.id, "approve")}
                disabled={deciding === r.id}
                className="px-3 py-1.5 rounded-[9px] bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-medium transition-colors disabled:opacity-50 shrink-0"
              >
                Впустить
              </button>
              <button
                onClick={() => decideRequest(r.id, "reject")}
                disabled={deciding === r.id}
                className="px-3 py-1.5 rounded-[9px] text-[12px] text-[#8a7550] hover:bg-black/[0.04] transition-colors disabled:opacity-50 shrink-0"
              >
                Отклонить
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Общая ссылка: одну можно кинуть в чат клуба или разослать всем из списка */}
      {clubLink && linkOpen && (
        <div className="surface p-4">
          <InviteLink
            url={clubLink}
            label="Общая ссылка клуба"
            hint="Для списка целиком: отправьте её всем сразу. Бот попросит номер телефона и сам найдёт человека среди карточек."
          />
        </div>
      )}

      {/* List */}
      {loading ? (
        <div className="flex justify-center py-12"><div className="w-6 h-6 rounded-full border-2 border-[#111] border-t-transparent animate-spin" /></div>
      ) : (
        <div className="surface overflow-hidden">
          {users.length === 0 ? (
            <div className="flex flex-col items-center py-12 text-[#a1a1a6]">
              <Users className="h-8 w-8 mb-2" />
              <p className="text-[13px]">{anyFilter || search.trim() ? "Никто не подходит под фильтры" : "Нет резидентов"}</p>
              {anyFilter && (
                <button onClick={resetFilters} className="mt-2 text-[12px] text-[#636366] hover:text-[#111] underline underline-offset-4">Сбросить фильтры</button>
              )}
            </div>
          ) : (
            <>
              {/* Колонки вместо меток в конце строки: справа было пустое поле
                  и ряд непонятных иконок. Теперь там то, ради чего смотрят
                  список — чем занимается, в каком состоянии, до когда оплачено */}
              <div className="hidden md:grid grid-cols-[16px_minmax(0,1.2fr)_minmax(0,1fr)_132px_132px_32px] items-center gap-x-4 px-4 py-2 border-b border-black/[0.05] text-[11px] uppercase tracking-wide text-[#86868b] font-medium">
                <SelectBox
                  label="Выбрать всех в списке"
                  checked={selected.length > 0 && selected.length === users.length}
                  indeterminate={selected.length > 0}
                  onChange={selectAllVisible}
                />
                <span>Резидент</span><span>Направление</span><span>Состояние</span><span>Членство</span><span />
              </div>
              <div className="divide-y divide-black/[0.04]">
                {users.map(u => (
                  <div key={u.id}
                    className={`group relative grid grid-cols-[16px_minmax(0,1fr)_32px] md:grid-cols-[16px_minmax(0,1.2fr)_minmax(0,1fr)_132px_132px_32px] items-center gap-x-3 md:gap-x-4 px-4 py-2.5 transition-colors ${selectedIds.has(u.id) ? "bg-black/[0.035]" : "hover:bg-black/[0.02]"}`}>
                    <SelectBox label={`Выбрать: ${u.firstName} ${u.lastName ?? ""}`.trim()} checked={selectedIds.has(u.id)} onChange={on => toggleOne(u.id, on)} />
                    {/* Вся строка ведёт в карточку: ссылка растянута на строку
                        через after:, а меню «⋯» лежит поверх неё */}
                    <Link href={`/users/${u.id}?from=${encodeURIComponent(backHere())}`}
                      className="flex items-center gap-3 min-w-0 after:absolute after:inset-0 after:content-['']">
                      <Avatar u={u} />
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 text-[13px] font-medium text-[#111]">
                          <span className="truncate">{u.firstName} {u.lastName}</span>
                          {u.isModerator && <ModeratorBadge className="shrink-0" />}
                          {(() => { const a = eventActivity(u); return a.inactive ? <InactiveBadge lastVisit={a.lastVisit} compact /> : null; })()}
                        </p>
                        {/* На широком экране направление — своя колонка, под именем контакт.
                            На телефоне колонок нет: под именем то, по чему узнают человека */}
                        <p className="text-[12px] text-[#6e6e73] truncate">
                          <span className="md:hidden">{u.bizField || contactOf(u) || "контактов нет"}</span>
                          <span className="hidden md:inline">{contactOf(u) || <span className="text-[#a1a1a6]">контактов нет</span>}</span>
                        </p>
                        <div className="md:hidden flex flex-wrap items-center gap-1 mt-1 empty:hidden">
                          <ResidentBadge user={u} quiet />
                          {tracksMembership(u) && <MembershipBadge paidUntil={u.paidUntil} />}
                        </div>
                      </div>
                    </Link>

                    <p className="hidden md:block text-[12px] text-[#3f3f44] truncate" title={u.bizField ?? undefined}>
                      {u.bizField || <span className="text-[#a1a1a6]">анкета не заполнена</span>}
                    </p>
                    <div className="hidden md:block"><ResidentBadge user={u} /></div>
                    <div className="hidden md:block"><MembershipCell u={u} /></div>

                    <div className="relative z-10 flex justify-end">
                      <Menu trigger={
                        <button aria-label={`Действия: ${u.firstName} ${u.lastName ?? ""}`.trim()}
                          className="w-8 h-8 flex items-center justify-center rounded-lg text-[#86868b] hover:text-[#111] hover:bg-black/[0.06] data-[state=open]:bg-black/[0.06] data-[state=open]:text-[#111] transition-colors">
                          <MoreHorizontal className="h-4 w-4" />
                        </button>
                      }>
                        {!u.isStaff && (
                          <MenuItem icon={SquareKanban} onSelect={() => openCard("user", u.id)} hint="Этап, группа и задачи — не уходя из списка">
                            Быстрый просмотр
                          </MenuItem>
                        )}
                        <MenuItem icon={Edit2} onSelect={() => openEdit(u)}>Редактировать</MenuItem>
                        <MenuSeparator />
                        <MenuItem icon={Shield} onSelect={() => patchUser(u, { isModerator: !u.isModerator }, "Не удалось изменить отметку")}>
                          {u.isModerator ? "Снять «Модератор»" : "Сделать модератором"}
                        </MenuItem>
                        <MenuItem icon={Briefcase} onSelect={() => toggleStaff(u)}>
                          {u.isStaff ? "Снять «Сотрудник»" : "Отметить сотрудником"}
                        </MenuItem>
                        {/* Вышедшему доступ открывают возвратом в клуб, а не этой кнопкой */}
                        {canToggleAccess(u) && (
                          <MenuItem icon={u.status === "active" ? Ban : UserCheck}
                            onSelect={() => setStatus(u, u.status === "active" ? "blocked" : "active")}
                            hint={u.status === "active" ? "Бот перестанет отвечать. Из клуба человек не выйдет" : undefined}>
                            {u.status === "active" ? "Закрыть доступ к боту" : "Открыть доступ к боту"}
                          </MenuItem>
                        )}
                        <MenuSeparator />
                        <MenuItem icon={Trash2} danger onSelect={() => handleDelete(u)}>Удалить карточку</MenuItem>
                      </Menu>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* Массовые действия: продление, дата, модераторы, доступ — для отмеченных */}
      <BulkBar
        selected={selected}
        visibleCount={users.length}
        onSelectAll={() => selectAllVisible(true)}
        onClear={() => selectAllVisible(false)}
        onDone={() => { selectAllVisible(false); load(); }}
      />
      {/* Место под панель, чтобы она не закрывала последние строки */}
      {selected.length > 0 && <div className="h-16" />}
    </div>
  );
}
