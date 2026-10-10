"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CardLink, useCards } from "@/components/admin/pipeline/card-provider";
import { SquareKanban } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InviteLink } from "@/components/ui/invite-link";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { MembershipBadge } from "@/components/ui/membership-badge";
import { ResidentBadge, ModeratorBadge } from "@/components/ui/resident-badge";
import { UserForm, userFormValues, emptyUserForm, reasonOf, type UserFormValues } from "@/components/admin/user-form";
import { QuickAddResident } from "@/components/admin/quick-add-resident";
import { plural } from "@/lib/membership";
import {
  residentState, membershipFilterState, tracksMembership, canToggleAccess, isPaying,
  STATE_INFO, STATE_ORDER, IN_CLUB, type ResidentState,
} from "@/lib/resident-state";
import { Plus, Search, Edit2, Trash2, X, Check, Users, FileSpreadsheet, ChevronRight, Download, Ban, UserCheck, Briefcase, Link2, Shield } from "lucide-react";
import { formatDate } from "@/lib/utils";

/** Фильтр «Кто»: все, платящие, все в клубе, одно состояние или модераторы */
type Who = "all" | "paying" | "in_club" | "moderators" | ResidentState;
const WHO_VALUES: readonly Who[] = ["all", "paying", "in_club", "moderators", ...STATE_ORDER];
import { PageHelp } from "@/components/ui/page-help";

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
  registrations: Array<{ event: { title: string; date: string }; status: string }>;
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
      <span className={`text-[11px] shrink-0 ${on ? "text-[#8e8e93]" : "text-[#aeaeb2]"}`}>
        {label}
      </span>
      <select
        value={value}
        onChange={e => onChange(e.target.value as T)}
        className={`bg-transparent text-[12px] font-medium outline-none cursor-pointer pr-0.5 ${
          on ? "text-[#1d1d1f]" : "text-[#6e6e73]"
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

function PageHeader({ count, total, inClub, paying, onShowPaying, onImport, onExport, importing, fileRef, onCreate, hasClubLink, linkOpen, onToggleLink }: {
  count: number; total: number; inClub: number; importing: boolean;
  /** Резиденты в собственном смысле — у кого членство оплачено на сегодня */
  paying: number; onShowPaying: () => void; fileRef: React.RefObject<HTMLInputElement | null>;
  onImport: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onExport: () => void; onCreate: () => void;
  hasClubLink: boolean; linkOpen: boolean; onToggleLink: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="font-heading font-bold text-[22px] text-[#111] tracking-[-0.02em]">Резиденты</h1>
          <PageHelp
            title="Резиденты"
            description="Управление участниками бизнес-клуба. Здесь хранится база всех резидентов, их контакты и статусы."
            sections={[
              { icon: "👤", title: "Добавить резидента", body: "Нажмите «Добавить»: достаточно имени и одного контакта — телефона или @ника. Там же сразу выберите тариф и группу, а для новичка запустится внедрение. Анкету и юрлицо можно дописать в карточке позже." },
              { icon: "📥", title: "Импорт из Excel", body: "Загрузите рабочий файл как есть — нужный лист и колонки система найдёт сама, а заголовки разделов и повторы отсеет. Перед записью покажет, кого заведёт и кого дополнит: спорные строки решаете вы." },
              { icon: "📤", title: "Экспорт", body: "Скачайте текущую базу резидентов в формате Excel для работы вне системы." },
              { icon: "✏️", title: "Редактирование", body: "Кликните на резидента чтобы открыть его карточку и внести изменения." },
              { icon: "💳", title: "Сколько резидентов", body: "Резидент — тот, у кого членство оплачено на сегодня (в том числе истекающее). Это главное число в шапке; по клику — список платящих. Остальные карточки — в «всего»: должники, те, кому членство не заводили, сотрудники и вышедшие." },
              { icon: "🏷️", title: "Кто есть кто", body: "У каждого человека одно состояние: «В клубе», «Внедрение», «Не вошёл в бот» (нужно отправить ссылку), «Доступ закрыт» (бот ему не отвечает, но из клуба он не выходил), «Вышел из клуба» или «Сотрудник». Вышедшие и сотрудники стоят в конце списка, и срок членства у них не считается." },
              { icon: "🔍", title: "Поиск", body: "Используйте строку поиска для быстрого нахождения резидента по имени, телефону или username." },
            ]}
          />
        </div>
        {/* Резиденты — это те, кто платит. Раньше главным числом было «в клубе»,
            и туда попадали и должники, и те, кому членство не заводили.
            Остальные — в «всего»; число платящих — ссылка на их список */}
        <p className="text-[12px] text-[#888] mt-0.5">
          <button onClick={onShowPaying} className="font-semibold text-[#111] hover:underline underline-offset-2" title="Показать только платящих">
            {paying} {plural(paying, "резидент платит", "резидента платят", "резидентов платят")}
          </button>
          {` · в клубе ${inClub} · всего ${total} ${plural(total, "карточка", "карточки", "карточек")}`}
          {count !== total && ` · показано ${count}`}
        </p>
      </div>
      <div className="flex items-center gap-1.5">
        {/* Общая ссылка нужна раз в неделю, а занимала верх страницы при каждом
            заходе — теперь она под кнопкой */}
        {hasClubLink && (
          <Button variant={linkOpen ? "secondary" : "ghost"} size="sm" onClick={onToggleLink} title="Общая ссылка-приглашение в клуб">
            <Link2 className="h-3.5 w-3.5" />Ссылка в клуб
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={onExport} title="Экспорт в Excel">
          <Download className="h-3.5 w-3.5" />
        </Button>
        <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" onChange={onImport} className="hidden" />
        <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={importing}>
          {importing ? <div className="w-3.5 h-3.5 rounded-full border-2 border-current border-t-transparent animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5" />}
          {importing ? "Импорт…" : "Excel"}
        </Button>
        <Button size="sm" onClick={onCreate}>
          <Plus className="h-3.5 w-3.5" />Добавить
        </Button>
      </div>
    </div>
  );
}

export default function UsersPage() {
  const router = useRouter();
  const params = useSearchParams();
  const [search, setSearch] = useState(() => params.get("q") ?? "");
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<User | null>(null);
  const [form, setForm] = useState<UserFormValues>(emptyUserForm);
  const [importResult, setImportResult] = useState<{ created: number; updated: number; skipped: number; errors?: string[] } | null>(null);
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [choices, setChoices] = useState<Record<number, "create" | "update" | "skip">>({});
  const [applying, setApplying] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [requests, setRequests] = useState<JoinRequest[]>([]);
  const [clubLink, setClubLink] = useState("");
  const [linkOpen, setLinkOpen] = useState(false);
  const [deciding, setDeciding] = useState<string | null>(null);

  const [allUsers, setAllUsers] = useState<User[]>([]);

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

  // Записываем в адрес только ненулевые фильтры — чистый /users остаётся чистым.
  // replace, а не push: каждый щелчок по фильтру не должен плодить записи в истории
  useEffect(() => {
    const q = new URLSearchParams();
    if (profileFilter !== "all") q.set("profile", profileFilter);
    if (dueFilter !== "all") q.set("due", dueFilter);
    if (whoFilter !== "all") q.set("who", whoFilter);
    if (search.trim()) q.set("q", search.trim());
    const next = q.toString();
    if (next !== params.toString()) router.replace(next ? `/users?${next}` : "/users", { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileFilter, dueFilter, whoFilter, search]);

  /** Адрес списка с текущими фильтрами — карточка вернёт сюда, а не на голый /users */
  const backHere = () => {
    const q = params.toString();
    return q ? `/users?${q}` : "/users";
  };

  type Filters = {
    profile: typeof profileFilter; due: typeof dueFilter;
    who: Who; q: string;
  };
  const current: Filters = { profile: profileFilter, due: dueFilter, who: whoFilter, q: search };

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

  const inClubCount = allUsers.filter(u => IN_CLUB.includes(residentState(u))).length;
  const payingCount = allUsers.filter(u => isPaying(u)).length;
  const anyFilter = profileFilter !== "all" || dueFilter !== "all" || whoFilter !== "all";
  const resetFilters = () => {
    setProfileFilter("all"); setDueFilter("all"); setWhoFilter("all");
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
    if (!res.ok) { alert(await reasonOf(res)); return; }
    const data = await res.json().catch(() => null);
    // Впустили, но сообщение с кнопкой «Запустить бота» не дошло — человек
    // об этом не узнает, если менеджер не напишет ему сам
    if (data?.notified === false) {
      alert(`Доступ открыт, но сообщение человеку не дошло: ${data.notifyError ?? "причина неизвестна"}.\n\nНапишите ему сами, чтобы он открыл бота и нажал /start.`);
    }
    await load();
  };

  // Перечитываем и после действий в карточке воронки: этап или группа могли смениться
  const { version } = useCards();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [version]);

  // Список считается прямо из фильтров, без копии в состоянии: копия
  // обновлялась эффектом и на один кадр отставала от фильтров.
  // Сначала те, с кем идёт работа, внизу — вышедшие. Внутри группы порядок
  // с сервера: новые карточки сверху. sort стабилен, его и хватает
  const order = (u: User) => STATE_ORDER.indexOf(residentState(u));
  const users = allUsers.filter(u => matches(u, current)).sort((a, b) => order(a) - order(b));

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
    if (!res.ok) { alert(`${failText}\n\n${await reasonOf(res)}`); return false; }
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
    if (!confirm(u.isStaff
      ? `Снять с «${name}» отметку «сотрудник»? Карточка снова станет резидентской: появится срок членства и напоминания о продлении.`
      : `Отметить «${name}» как сотрудника клуба? Членство с него не спрашивается: он пропадёт из напоминаний о продлении и сводок.`)) return;
    await patchUser(u, { isStaff: !u.isStaff }, "Не удалось изменить отметку");
  };

  const handleDelete = async (u: User) => {
    const name = `${u.firstName} ${u.lastName || ""}`.trim();
    if (!confirm(`Удалить карточку «${name}»?`)) return;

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

      if (!data.canBlock) { alert(`«${name}» удалить нельзя (${parts}). Доступ к боту уже закрыт.`); return; }
      if (!confirm(
        `«${name}» удалить нельзя — потеряется история (${parts}).\n\n` +
        `Закрыть доступ к боту вместо удаления? Бот перестанет отвечать человеку, история сохранится.\n\n` +
        `Если человек ушёл из клуба — лучше переведите его в «Вышел» на карточке и укажите причину.`
      )) return;

      await setStatus(u, "blocked");
      return;
    }

    alert(`Не удалось удалить\n\n${data?.error ?? `HTTP ${res.status}`}`);
  };

  /**
   * Файл сначала разбираем и показываем, что произойдёт, — и только после
   * подтверждения пишем в базу. Раньше импорт писал сразу: на рабочей таблице,
   * где заголовки разделов идут вперемешку с людьми, ошибку было видно только
   * по испорченным карточкам.
   */
  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    setImporting(true); setImportResult(null);
    try {
      const fd = new FormData(); fd.append("file", file);
      const r = await fetch("/api/users/import/preview", { method: "POST", body: fd });
      const data = await r.json().catch(() => null);
      if (!r.ok) { alert(`Не удалось разобрать файл\n\n${data?.error ?? `HTTP ${r.status}`}`); return; }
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
      e.target.value = "";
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
      if (!r.ok) { alert(`Импорт не выполнен\n\n${data?.error ?? `HTTP ${r.status}`}`); return; }
      setPreview(null);
      setImportResult(data);
      load();
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader count={users.length} total={allUsers.length} inClub={inClubCount} paying={payingCount}
        onShowPaying={() => { resetFilters(); setWhoFilter("paying"); }} importing={importing} fileRef={fileRef} onImport={handleImport} onExport={() => { window.location.href = "/api/users/export"; }} onCreate={openCreate}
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

      {/* Search */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#bbb]" />
        <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Поиск по имени, username, направлению…" className="pl-8" />
      </div>

      {/*
        Все четыре набора — одной строкой. Рядами кнопок они занимали пол-экрана,
        а три ряда ещё и начинались с почти одинакового «Все · 72»: по кнопке
        было не понять, что именно она сбрасывает. Здесь у каждого списка своя
        подпись, а число рядом с вариантом — сколько людей останется, если его
        выбрать.
      */}
      <div className="flex flex-wrap items-center gap-2">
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

        {/* Кто это для клуба. Первым — главный вопрос: кто в клубе, а кто
            нет. Раньше на это отвечали два фильтра, «Статус» и «Роль», и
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

        {anyFilter && (
          <button
            onClick={resetFilters}
            className="flex items-center gap-1 text-[12px] text-[#8e8e93] hover:text-[#1d1d1f] transition-colors px-1"
          >
            <X className="h-3 w-3" />Сбросить
          </button>
        )}
      </div>

      {/*
        Предпросмотр импорта. Ради него всё и затевалось: рабочая таблица
        приезжает с заголовками разделов, повторами и пустыми ячейками, и
        решение по спорным строкам должен принимать человек, а не догадка.
      */}
      {preview && (
        <Modal open onClose={() => setPreview(null)} title="Что будет импортировано" width="lg">
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Stat n={preview.counts.create} label="завести" tone="bg-emerald-50 text-emerald-800" />
              <Stat n={preview.counts.update} label="дополнить" tone="bg-blue-50 text-blue-800" />
              {preview.counts.conflict > 0 && (
                <Stat n={preview.counts.conflict} label="совпали по имени" tone="bg-amber-50 text-amber-900" />
              )}
              {preview.skipped.length > 0 && (
                <Stat n={preview.skipped.length} label="не люди" tone="bg-black/[0.04] text-[#6e6e73]" />
              )}
            </div>

            <p className="text-[11.5px] text-[#8e8e93]">
              Лист «{preview.sheetUsed}» из {preview.sheetsSeen.length}. Колонки:{" "}
              {Object.entries(preview.columnMap).map(([, name]) => name).join(", ") || "не распознаны"}
            </p>

            {preview.collapsed.length > 0 && (
              <div className="rounded-xl bg-black/[0.03] px-3 py-2 text-[11.5px] text-[#6e6e73]">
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
                      <p className="text-[12.5px] text-[#111]">
                        {it.person.firstName} {it.person.lastName ?? ""}
                        <span className="text-[#c7c7cc] ml-1.5">стр. {it.person.row}</span>
                      </p>
                      <p className="text-[11px] text-[#999] truncate">
                        {[it.person.phone, it.person.username && `@${it.person.username}`, it.person.mmGroup]
                          .filter(Boolean).join(" · ") || "без контактов"}
                      </p>

                      {it.decision !== "create" && (
                        <p className={`text-[11px] mt-0.5 ${it.decision === "conflict" ? "text-amber-700" : "text-[#8e8e93]"}`}>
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
                      className="shrink-0 text-[11.5px] rounded-lg border border-black/[0.1] bg-white px-1.5 py-1 outline-none"
                    >
                      {it.matchId && <option value="update">дополнить</option>}
                      <option value="create">завести нового</option>
                      <option value="skip">пропустить</option>
                    </select>
                  </div>
                ))}
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setPreview(null)}>Отмена</Button>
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
                <p className="text-[12.5px] font-medium text-[#111] truncate">
                  {r.firstName} {r.lastName || ""}
                  {r.username && <span className="text-[#999] font-normal"> @{r.username}</span>}
                </p>
                <p className="text-[11px] text-[#999]">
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
            <div className="flex flex-col items-center py-12 text-[#ccc]">
              <Users className="h-8 w-8 mb-2" />
              <p className="text-[13px]">{anyFilter || search.trim() ? "Никто не подходит под фильтры" : "Нет резидентов"}</p>
              {anyFilter && (
                <button onClick={resetFilters} className="mt-2 text-[12px] text-[#888] hover:text-[#111] underline underline-offset-4">Сбросить фильтры</button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-black/[0.04]">
              {users.map((u) => (
                /* Строка ведёт в карточку: там вся история человека сразу,
                   раньше вместо неё раскрывался куцый блок с той же анкетой */
                <Link
                  key={u.id}
                  href={`/users/${u.id}?from=${encodeURIComponent(backHere())}`}
                  className="group flex items-center gap-3 px-4 py-2.5 hover:bg-black/[0.02] transition-colors"
                >
                  <div className="w-8 h-8 rounded-full bg-black/6 flex items-center justify-center text-[12px] font-semibold shrink-0">
                    {u.firstName[0]}{u.lastName?.[0] || ""}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[13px] font-medium text-[#111] truncate">{u.firstName} {u.lastName}</p>
                    {/* Одна строка под именем: направление, а без него — контакт.
                        По направлению менеджер узнаёт человека; ник и телефон
                        видны в карточке, на списке они только шумели */}
                    <p className="text-[11px] text-[#999] truncate">
                      {u.bizField || (u.username ? `@${u.username}` : u.phone) || <span className="text-[#c8c8c8]">анкета не заполнена</span>}
                    </p>
                  </div>

                  {/* Метки — только исключения: одно состояние человека и срок
                      членства. Раньше у вышедшего висело сразу «вышел», «Заблок.»
                      и красное «Просрочено» — три значка про одно событие */}
                  <div className="hidden sm:flex items-center gap-1.5 shrink-0">
                    {u.isModerator && <ModeratorBadge />}
                    <ResidentBadge user={u} quiet />
                    {tracksMembership(u) && <MembershipBadge paidUntil={u.paidUntil} />}
                  </div>

                  {/* Действия по наведению: на 60 строк по пять иконок, да ещё
                      красная корзина в каждой, были главным шумом страницы.
                      На телефоне наведения нет — там они видны всегда */}
                  <div className="flex items-center gap-0.5 shrink-0 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                    {!u.isStaff && (
                      <CardLink kind="user" id={u.id} title="Открыть панель поверх списка: этап, группа, задачи"
                        className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/6 transition-colors">
                        <SquareKanban className="h-3.5 w-3.5 text-[#999]" />
                      </CardLink>
                    )}
                    <button onClick={e => { e.preventDefault(); openEdit(u); }}
                      title="Редактировать"
                      className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/6 transition-colors">
                      <Edit2 className="h-3.5 w-3.5 text-[#999]" />
                    </button>
                    <button onClick={e => { e.preventDefault(); patchUser(u, { isModerator: !u.isModerator }, "Не удалось изменить отметку"); }}
                      title={u.isModerator ? "Снять плашку «Модератор»" : "Отметить модератором"}
                      className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/6 transition-colors">
                      <Shield className={`h-3.5 w-3.5 ${u.isModerator ? "text-violet-600" : "text-[#bbb]"}`} />
                    </button>
                    <button onClick={e => { e.preventDefault(); toggleStaff(u); }}
                      title={u.isStaff ? "Снять отметку «сотрудник»" : "Отметить как сотрудника клуба"}
                      className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/6 transition-colors">
                      <Briefcase className={`h-3.5 w-3.5 ${u.isStaff ? "text-[#111]" : "text-[#bbb]"}`} />
                    </button>
                    {/* Вышедшему доступ открывают возвратом в клуб, а не этой кнопкой */}
                    {canToggleAccess(u) && (
                      <button onClick={e => { e.preventDefault(); setStatus(u, u.status === "active" ? "blocked" : "active"); }}
                        title={u.status === "active" ? "Закрыть доступ к боту — из клуба человек не выйдет, история сохранится" : "Открыть доступ к боту"}
                        className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/6 transition-colors">
                        {u.status === "active"
                          ? <Ban className="h-3.5 w-3.5 text-[#999]" />
                          : <UserCheck className="h-3.5 w-3.5 text-emerald-600" />}
                      </button>
                    )}
                    <button onClick={e => { e.preventDefault(); handleDelete(u); }}
                      title="Удалить карточку"
                      className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-red-50 transition-colors">
                      <Trash2 className="h-3.5 w-3.5 text-[#bbb] hover:text-red-500" />
                    </button>
                  </div>
                  <ChevronRight className="h-3.5 w-3.5 text-[#ccc] shrink-0" />
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
