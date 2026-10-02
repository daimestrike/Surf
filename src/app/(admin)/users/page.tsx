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
import { Badge } from "@/components/ui/badge";
import { MembershipBadge } from "@/components/ui/membership-badge";
import { UserForm, userFormValues, emptyUserForm, reasonOf, type UserFormValues } from "@/components/admin/user-form";
import { membershipState, plural } from "@/lib/membership";
import { Plus, Search, Edit2, Trash2, X, Check, Users, FileSpreadsheet, ChevronRight, Download, Ban, UserCheck, Briefcase, Link2 } from "lucide-react";
import { formatDate } from "@/lib/utils";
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

function PageHeader({ count, total, onImport, onExport, importing, fileRef, onCreate, hasClubLink, linkOpen, onToggleLink }: {
  count: number; total: number; importing: boolean; fileRef: React.RefObject<HTMLInputElement | null>;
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
              { icon: "👤", title: "Добавить резидента", body: "Нажмите «+» чтобы вручную создать нового участника. Укажите имя, телефон и Telegram ID." },
              { icon: "📥", title: "Импорт из Excel", body: "Загрузите рабочий файл как есть — нужный лист и колонки система найдёт сама, а заголовки разделов и повторы отсеет. Перед записью покажет, кого заведёт и кого дополнит: спорные строки решаете вы." },
              { icon: "📤", title: "Экспорт", body: "Скачайте текущую базу резидентов в формате Excel для работы вне системы." },
              { icon: "✏️", title: "Редактирование", body: "Кликните на резидента чтобы открыть его карточку и внести изменения." },
              { icon: "🔍", title: "Поиск", body: "Используйте строку поиска для быстрого нахождения резидента по имени, телефону или username." },
            ]}
          />
        </div>
        {/* Раньше здесь стояло отфильтрованное число рядом с общим числом
            активных — при включённом фильтре получалось «3 участников · 24
            активных». Теперь либо общее число, либо честное «N из M» */}
        <p className="text-[12px] text-[#888] mt-0.5">
          {count === total ? `${total} ${plural(total, "участник", "участника", "участников")}` : `Показано ${count} из ${total}`}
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
  const [users, setUsers] = useState<User[]>([]);
  const router = useRouter();
  const params = useSearchParams();
  const [search, setSearch] = useState(() => params.get("q") ?? "");
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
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
  /** Сколько людей реально дошло до бота — раньше это считалось глазами по бейджам */
  const statusOf = (u: User) =>
    u.status !== "active" ? "blocked" : u.telegramId ? "active" : "pending";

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
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "pending" | "blocked">(
    () => pick("status", ["all", "active", "pending", "blocked"] as const, "all"));
  /** Сотрудники клуба сидят в том же боте, но резидентами не считаются */
  const [roleFilter, setRoleFilter] = useState<"all" | "residents" | "staff">(
    () => pick("role", ["all", "residents", "staff"] as const, "all"));

  // Записываем в адрес только ненулевые фильтры — чистый /users остаётся чистым.
  // replace, а не push: каждый щелчок по фильтру не должен плодить записи в истории
  useEffect(() => {
    const q = new URLSearchParams();
    if (profileFilter !== "all") q.set("profile", profileFilter);
    if (dueFilter !== "all") q.set("due", dueFilter);
    if (statusFilter !== "all") q.set("status", statusFilter);
    if (roleFilter !== "all") q.set("role", roleFilter);
    if (search.trim()) q.set("q", search.trim());
    const next = q.toString();
    if (next !== params.toString()) router.replace(next ? `/users?${next}` : "/users", { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileFilter, dueFilter, statusFilter, roleFilter, search]);

  /** Адрес списка с текущими фильтрами — карточка вернёт сюда, а не на голый /users */
  const backHere = () => {
    const q = params.toString();
    return q ? `/users?${q}` : "/users";
  };

  type Filters = {
    profile: typeof profileFilter; due: typeof dueFilter;
    status: typeof statusFilter; role: typeof roleFilter; q: string;
  };
  const current: Filters = { profile: profileFilter, due: dueFilter, status: statusFilter, role: roleFilter, q: search };

  /**
   * Один предикат на всё: и список, и счётчики на кнопках считаются им же.
   * Раньше отбор жил в одном месте, а числа на кнопках — в другом, и они
   * разъезжались, стоило включить любой фильтр.
   */
  const matches = (u: User, f: Filters) => {
    if (f.profile === "filled" && !hasProfile(u)) return false;
    if (f.profile === "empty" && hasProfile(u)) return false;
    if (f.due !== "all" && membershipState(u.paidUntil) !== f.due) return false;
    if (f.status !== "all" && statusOf(u) !== f.status) return false;
    if (f.role === "staff" && !u.isStaff) return false;
    if (f.role === "residents" && u.isStaff) return false;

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

  const staffCount = allUsers.filter(u => u.isStaff).length;
  const anyFilter = profileFilter !== "all" || dueFilter !== "all" || statusFilter !== "all" || roleFilter !== "all";
  const resetFilters = () => {
    setProfileFilter("all"); setDueFilter("all"); setStatusFilter("all"); setRoleFilter("all");
  };

  const load = async () => {
    setLoading(true);
    const [usersRes, joinRes] = await Promise.all([
      fetch(`/api/users`),
      fetch(`/api/join-requests`),
    ]);
    const data = await usersRes.json();
    setAllUsers(data);
    setUsers(data);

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
    await load();
  };

  // Перечитываем и после действий в карточке воронки: этап или группа могли смениться
  const { version } = useCards();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [version]);

  useEffect(() => {
    setUsers(allUsers.filter(u => matches(u, current)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, allUsers, profileFilter, dueFilter, statusFilter, roleFilter]);

  const openCreate = () => { setEditing(null); setForm(emptyUserForm); setShowForm(true); };
  const openEdit = (u: User) => {
    setEditing(u);
    setForm(userFormValues(u as unknown as Record<string, string | boolean | null>));
    setShowForm(true);
  };

  const setStatus = async (u: User, status: "active" | "blocked") => {
    const res = await fetch(`/api/users/${u.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (!res.ok) { alert(`Не удалось изменить статус\n\n${await reasonOf(res)}`); return; }
    load();
  };

  /** Отметка «сотрудник» в один клик — открывать форму ради галочки незачем */
  const toggleStaff = async (u: User) => {
    const res = await fetch(`/api/users/${u.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isStaff: !u.isStaff }),
    });
    if (!res.ok) { alert(`Не удалось изменить отметку\n\n${await reasonOf(res)}`); return; }
    load();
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

      if (!data.canBlock) { alert(`«${name}» удалить нельзя (${parts}). Карточка уже заблокирована.`); return; }
      if (!confirm(
        `«${name}» удалить нельзя — потеряется история (${parts}).\n\n` +
        `Заблокировать вместо удаления? Резидент потеряет доступ к боту, история сохранится.`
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
      <PageHeader count={users.length} total={allUsers.length} importing={importing} fileRef={fileRef} onImport={handleImport} onExport={() => { window.location.href = "/api/users/export"; }} onCreate={openCreate}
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

        {/* Кого звать продлеваться. Раньше срок членства нигде не хранился —
            и этот список приходилось держать в голове или в отдельной таблице */}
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

        {/* Сотрудников показываем, только если они есть: иначе список — чистый шум */}
        {staffCount > 0 && (
          <FilterSelect
            label="Роль"
            value={roleFilter}
            onChange={setRoleFilter}
            options={[
              ["all", "Любая", null],
              ["residents", "Резиденты", countIf("role", "residents")],
              ["staff", "Сотрудники", countIf("role", "staff")],
            ]}
          />
        )}

        {/* Кто уже в боте, а кто только в таблице */}
        <FilterSelect
          label="Статус"
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            ["all", "Любой", null],
            ["active", "В боте", countIf("status", "active")],
            ["pending", "Ждут входа", countIf("status", "pending")],
            ["blocked", "Заблокированы", countIf("status", "blocked")],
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

      {/* Окном, а не сверху страницы: резидентов десятки, и ради правки одного
          из конца списка пришлось бы каждый раз листать наверх */}
      <Modal
        open={showForm}
        onClose={() => setShowForm(false)}
        title={editing ? "Редактировать резидента" : "Новый резидент"}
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
              <p className="text-[13px]">Нет резидентов</p>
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

                  {/* Метки — только исключения. «Активен» был на каждой строке и
                      ничего не сообщал; теперь видно лишь то, что требует внимания */}
                  <div className="hidden sm:flex items-center gap-1.5 shrink-0">
                    {!u.isStaff && u.stage === "onboarding" && (
                      <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-teal-50 text-teal-700">внедрение</span>
                    )}
                    {!u.isStaff && u.stage === "left" && (
                      <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-black/[0.05] text-[#888]">вышел</span>
                    )}
                    {u.isStaff
                      ? <Badge variant="secondary">Сотрудник</Badge>
                      : <MembershipBadge paidUntil={u.paidUntil} />}
                    {u.status !== "active"
                      ? <Badge variant="destructive">Заблок.</Badge>
                      : !u.telegramId && <span className="text-[10.5px] text-amber-700" title="Не подтвердил себя в боте — отправьте ему ссылку из карточки">не в боте</span>}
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
                    <button onClick={e => { e.preventDefault(); toggleStaff(u); }}
                      title={u.isStaff ? "Снять отметку «сотрудник»" : "Отметить как сотрудника клуба"}
                      className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/6 transition-colors">
                      <Briefcase className={`h-3.5 w-3.5 ${u.isStaff ? "text-[#111]" : "text-[#bbb]"}`} />
                    </button>
                    <button onClick={e => { e.preventDefault(); setStatus(u, u.status === "active" ? "blocked" : "active"); }}
                      title={u.status === "active" ? "Заблокировать — закроет доступ к боту, история сохранится" : "Разблокировать"}
                      className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/6 transition-colors">
                      {u.status === "active"
                        ? <Ban className="h-3.5 w-3.5 text-[#999]" />
                        : <UserCheck className="h-3.5 w-3.5 text-emerald-600" />}
                    </button>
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
