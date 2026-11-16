"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { UsersRound, Plus, Pencil, Calendar, Loader2, Search, RefreshCw, Send, UserMinus, MapPin, UserRound, MessageCircle, ChevronDown, Check } from "lucide-react";
import { CardLink, useCards } from "@/components/admin/pipeline/card-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Modal } from "@/components/ui/modal";
import { PageHelp } from "@/components/ui/page-help";
import { MembershipBadge } from "@/components/ui/membership-badge";
import { ResidentPicker, type PickableResident } from "@/components/admin/resident-picker";
import { ResidentGroups } from "@/components/admin/resident-groups";
import { ExtendMembership, type MembershipTariff } from "@/components/admin/extend-membership";
import { GROUP_KINDS, fmtDateTime, reasonOf } from "@/components/admin/pipeline/types";
import { membershipState, formatUntil, type MembershipState } from "@/lib/membership";

interface MemberUser {
  id: string; firstName: string; lastName: string | null; username: string | null; phone: string | null; stage: string;
  paidUntil: string | null; bizField: string | null; telegramId: string | null;
  tariffId: string | null; tariff: { price: number } | null;
}
interface Member { id: string; from: string; user: MemberUser }
interface Group {
  id: string; name: string; kind: string; city: string; description: string; curatorId: string | null; telegramChatId: string | null; calendarTag: string; isActive: boolean;
  curator: { id: string; name: string } | null;
  memberships: Member[];
  events: Array<{ id: string; title: string; date: string }>;
}
interface Admin { id: string; name: string }
interface Chat { chatId: string; title: string }

const EMPTY = { name: "", kind: "mastermind", city: "", description: "", curatorId: "", telegramChatId: "", calendarTag: "" };

/** Порядок разделов и подпись во множественном числе */
const KIND_ORDER = ["mastermind", "city", "special"];
const KIND_PLURAL: Record<string, string> = { mastermind: "Мастермайнды", city: "Городские группы", special: "Особые группы" };

/**
 * Фильтр по состоянию резидента. «Продлить» — главный повод открыть эту
 * страницу: куратор группы видит, кто из его людей скоро выпадет из клуба
 */
type Filter = "all" | "renew" | "expired" | "onboarding" | "none";
const FILTERS: Array<{ key: Filter; label: string; match: (u: MemberUser, s: MembershipState) => boolean }> = [
  { key: "all", label: "Все", match: () => true },
  { key: "renew", label: "Пора продлевать", match: (_, s) => s === "expiring" || s === "expired" },
  { key: "expired", label: "Просрочено", match: (_, s) => s === "expired" },
  { key: "onboarding", label: "Внедрение", match: u => u.stage === "onboarding" },
  { key: "none", label: "Без членства", match: (_, s) => s === "none" },
];

/** Сначала те, с кем надо что-то сделать, потом по имени */
const URGENCY: Record<MembershipState, number> = { expired: 0, expiring: 1, none: 2, active: 3 };
const fullName = (u: { firstName: string; lastName: string | null }) => `${u.firstName} ${u.lastName ?? ""}`.trim();

/** Сколько людей показывать в группе сразу: в городской их бывает полсотни */
const PREVIEW = 12;

/**
 * Группы клуба: состав, куратор, чат, ближайшие встречи.
 * Резидент может одновременно состоять в нескольких группах; история сохраняется.
 */
export default function ClubGroupsPage() {
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [chats, setChats] = useState<Chat[]>([]);
  const [admins, setAdmins] = useState<Admin[]>([]);
  const [tariffs, setTariffs] = useState<MembershipTariff[]>([]);
  const [editing, setEditing] = useState<Partial<Group> | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [managing, setManaging] = useState<MemberUser | null>(null);
  const [extending, setExtending] = useState<MemberUser | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const [adding, setAdding] = useState<Group | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState("");

  const load = useCallback(() => Promise.all([fetch("/api/club-groups"), fetch("/api/staff")]).then(async ([g, a]) => {
    if (g.ok) { const d = await g.json(); setGroups(d.groups); setChats(d.chats); }
    if (a.ok) { const d = await a.json(); setAdmins(Array.isArray(d) ? d : d.admins ?? []); }
  }), []);
  const { version, reload } = useCards();
  useEffect(() => { load(); }, [load, version]);
  useEffect(() => {
    fetch("/api/tariffs").then(r => (r.ok ? r.json() : [])).then((list: Array<MembershipTariff & { isActive?: boolean }>) =>
      setTariffs(list.filter(t => t.isActive !== false))).catch(() => {});
  }, []);

  // Подсказка после быстрого действия гаснет сама
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const json = (method: string, url: string, body?: unknown) =>
    fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

  const openNew = () => { setForm(EMPTY); setEditing({}); };
  const openEdit = (g: Group) => {
    setForm({ name: g.name, kind: g.kind, city: g.city, description: g.description, curatorId: g.curatorId ?? "", telegramChatId: g.telegramChatId ?? "", calendarTag: g.calendarTag });
    setEditing(g);
  };
  const save = async () => {
    const r = editing?.id ? await json("PATCH", `/api/club-groups/${editing.id}`, form) : await json("POST", "/api/club-groups", form);
    if (!r.ok) { alert(await reasonOf(r)); return; }
    setEditing(null); load();
  };
  const refreshMembers = async () => { await load(); await reload(); };
  const add = async (userId: string, groupId: string) => {
    const r = await json("POST", "/api/club-groups/members", { userId, groupId, action: "add" });
    if (!r.ok) { alert(await reasonOf(r)); return false; }
    await refreshMembers();
    setAdding(null);
    return true;
  };
  const remove = async (u: MemberUser, g: Group) => {
    // В другие группы человек остаётся, а выход пишется в историю
    if (!confirm(`Убрать ${fullName(u)} из группы «${g.name}»? В остальных группах резидент останется.`)) return;
    const r = await json("POST", "/api/club-groups/members", { userId: u.id, groupId: g.id, action: "remove" });
    if (!r.ok) { alert(await reasonOf(r)); return; }
    setNotice(`${fullName(u)} больше не в «${g.name}»`);
    await refreshMembers();
  };

  const groupsByUser = useMemo(() => {
    const result = new Map<string, Group[]>();
    for (const group of groups ?? []) for (const member of group.memberships) {
      result.set(member.user.id, [...(result.get(member.user.id) ?? []), group]);
    }
    return result;
  }, [groups]);

  /** Сколько уникальных людей под каждым фильтром — человек в двух группах считается один раз */
  const counts = useMemo(() => {
    const people = new Map<string, MemberUser>();
    for (const g of groups ?? []) if (showInactive || g.isActive) for (const m of g.memberships) people.set(m.user.id, m.user);
    return Object.fromEntries(FILTERS.map(f => [f.key, [...people.values()].filter(u => f.match(u, membershipState(u.paidUntil))).length])) as Record<Filter, number>;
  }, [groups, showInactive]);

  /**
   * Поиск ищет и по группе, и по людям в ней: «где сидит Иванов?» — самый
   * частый вопрос к этой странице. Найденные по человеку группы показывают
   * в составе только совпавших, чтобы имя не приходилось искать глазами.
   * Фильтр по состоянию работает так же: остаются группы, где такие есть
   */
  const visible = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (...f: Array<string | null | undefined>) =>
      words.length === 0 || words.every(w => f.filter(Boolean).join(" ").toLowerCase().includes(w));
    const rule = FILTERS.find(f => f.key === filter)!;

    return (groups ?? [])
      .filter(g => showInactive || g.isActive)
      .map(g => {
        const sorted = [...g.memberships].sort((a, b) =>
          URGENCY[membershipState(a.user.paidUntil)] - URGENCY[membershipState(b.user.paidUntil)]
          || fullName(a.user).localeCompare(fullName(b.user), "ru"));
        const byState = sorted.filter(m => rule.match(m.user, membershipState(m.user.paidUntil)));
        if (filter !== "all" && byState.length === 0) return null;
        if (words.length === 0) return { ...g, memberships: byState };
        const byGroup = hit(g.name, g.city, g.curator?.name, g.description);
        const members = byState.filter(m => hit(m.user.firstName, m.user.lastName, m.user.bizField, m.user.username, m.user.phone));
        if (!byGroup && members.length === 0) return null;
        return { ...g, memberships: byGroup ? byState : members };
      })
      .filter((g): g is Group => g !== null);
  }, [groups, showInactive, search, filter]);

  const sections = useMemo(() => {
    const kinds = [...KIND_ORDER, ...new Set(visible.map(g => g.kind).filter(k => !KIND_ORDER.includes(k)))];
    return kinds
      .map(kind => ({ kind, groups: visible.filter(g => g.kind === kind) }))
      .filter(s => s.groups.length > 0);
  }, [visible]);

  if (!groups) return <div className="flex justify-center py-20"><Loader2 className="h-6 w-6 animate-spin text-[#86868b]" /></div>;

  const narrowed = filter !== "all" || search.trim() !== "";

  return (
    <div className="space-y-4">
      {/* Заголовок и поиск в одной строке: страница — про список, а не про шапку */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2 mr-auto">
          <UsersRound className="h-4.5 w-4.5 text-[#111]" />
          <h1 className="font-heading font-bold text-[18px] text-[#111] tracking-[-0.02em]">Группы клуба</h1>
          <PageHelp title="Группы клуба" description="Мастермайнды, городские и особые группы: кто в какой, кто ведёт, когда встречи." sections={HELP} />
        </div>
        <div className="relative w-full sm:w-[260px] order-last sm:order-none">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#86868b]" />
          <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Группа или резидент…" className="pl-8 h-8 text-[12.5px]" />
        </div>
        <label className="text-[11.5px] text-[#636366] flex items-center gap-1.5"><input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} />выключенные</label>
        <Button size="sm" onClick={openNew}><Plus className="h-3.5 w-3.5" />Группа</Button>
      </div>

      {/* Фильтры по состоянию — с числом людей, чтобы сразу видеть объём работы */}
      <div className="flex gap-1.5 overflow-x-auto pb-0.5">
        {FILTERS.map(f => {
          const on = filter === f.key;
          const warn = (f.key === "renew" || f.key === "expired") && counts[f.key] > 0;
          return (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              className={`shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors ${
                on ? "bg-[#111] text-white" : "bg-black/[0.04] text-[#3f3f44] hover:bg-black/[0.07]"
              }`}
            >
              {f.label}
              <span className={`tabular-nums text-[11px] ${on ? "text-white/70" : warn ? (f.key === "expired" ? "text-red-600" : "text-amber-600") : "text-[#86868b]"}`}>
                {counts[f.key]}
              </span>
            </button>
          );
        })}
      </div>

      {visible.length === 0 && narrowed && (
        <div className="surface p-8 text-center text-[13px] text-[#636366]">
          {filter === "renew" && !search ? "Продлевать сейчас некого — у всех в группах членство в порядке 🎉" : "Ничего не нашлось"}
        </div>
      )}
      {visible.length === 0 && !narrowed && (
        <div className="surface p-8 text-center text-[13px] text-[#636366]">Групп пока нет. Заведите первую — и резидентов можно будет распределять на доске и в карточках.</div>
      )}

      {sections.map(section => (
        <section key={section.kind} className="space-y-2">
          <h2 className="flex items-baseline gap-2 px-0.5 text-[12px] font-semibold uppercase tracking-[0.04em] text-[#636366]">
            {KIND_PLURAL[section.kind] ?? GROUP_KINDS[section.kind] ?? section.kind}
            <span className="font-normal normal-case tracking-normal text-[#86868b]">{section.groups.length}</span>
          </h2>
          <div className="grid items-start gap-3 xl:grid-cols-2">
            {section.groups.map(g => {
              const full = groups.find(x => x.id === g.id)!;
              const open = narrowed || expanded.has(g.id);
              const shown = open ? g.memberships : g.memberships.slice(0, PREVIEW);
              return (
                <GroupCard
                  key={g.id}
                  group={g}
                  full={full}
                  chatTitle={g.telegramChatId ? chats.find(c => c.chatId === g.telegramChatId)?.title ?? "чат" : null}
                  shown={shown}
                  hidden={g.memberships.length - shown.length}
                  onExpand={() => setExpanded(s => new Set(s).add(g.id))}
                  onAdd={() => setAdding(full)}
                  onEdit={() => openEdit(full)}
                  renderMember={m => (
                    <MemberRow
                      key={m.id}
                      m={m}
                      also={groupsByUser.get(m.user.id)?.filter(o => o.id !== g.id) ?? []}
                      onExtend={() => setExtending(m.user)}
                      onGroups={() => setManaging(m.user)}
                      onRemove={() => remove(m.user, full)}
                    />
                  )}
                />
              );
            })}
          </div>
        </section>
      ))}

      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? "Группа" : "Новая группа"}>
        <div className="space-y-3">
          <Input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Название" />
          <div className="grid grid-cols-2 gap-3">
            <select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })} className="h-10 rounded-lg border border-black/10 bg-white/80 px-3 text-[13px]">
              {Object.entries(GROUP_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            <Input value={form.city} onChange={e => setForm({ ...form, city: e.target.value })} placeholder="Город" />
          </div>
          <Textarea value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} rows={2} placeholder="О группе: формат, день встреч" />
          <div className="grid grid-cols-2 gap-3">
            <select value={form.curatorId} onChange={e => setForm({ ...form, curatorId: e.target.value })} className="h-10 rounded-lg border border-black/10 bg-white/80 px-3 text-[13px]">
              <option value="">Куратор не назначен</option>
              {admins.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            <select value={form.telegramChatId} onChange={e => setForm({ ...form, telegramChatId: e.target.value })} className="h-10 rounded-lg border border-black/10 bg-white/80 px-3 text-[13px]">
              <option value="">Без чата</option>
              {chats.map(c => <option key={c.chatId} value={c.chatId}>{c.title}</option>)}
            </select>
          </div>
          <div>
            <Input value={form.calendarTag} onChange={e => setForm({ ...form, calendarTag: e.target.value })} placeholder="Тег в календаре, например «ММ-3»" />
            <p className="text-[11px] text-[#86868b] mt-1">Событие внешнего календаря с этим словом в названии считается встречей группы — бот напомнит её составу.</p>
          </div>
          <div className="flex justify-between items-center pt-1">
            {editing?.id ? (
              <button onClick={() => json("PATCH", `/api/club-groups/${editing.id}`, { isActive: !editing.isActive }).then(() => { setEditing(null); load(); })} className="text-[12px] text-[#636366] hover:text-[#111]">
                {editing.isActive ? "Выключить группу" : "Включить группу"}
              </button>
            ) : <span />}
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => setEditing(null)}>Отменить</Button>
              <Button size="sm" onClick={save} disabled={!form.name.trim()}>Сохранить</Button>
            </div>
          </div>
        </div>
      </Modal>

      <Modal open={!!managing} onClose={() => setManaging(null)} title={managing ? `Группы: ${fullName(managing)}` : "Группы резидента"}>
        {managing && <ResidentGroups userId={managing.id} groups={groups}
          selected={groupsByUser.get(managing.id) ?? []} onChanged={refreshMembers} />}
      </Modal>

      {/* key — чтобы окно каждый раз начиналось с данных этого резидента */}
      {extending && (
        <ExtendMembership
          key={extending.id}
          open
          onClose={() => setExtending(null)}
          card={extending}
          tariffs={tariffs}
          onDone={async () => {
            const who = fullName(extending);
            setExtending(null);
            await refreshMembers();
            setNotice(`Членство ${who} обновлено`);
          }}
        />
      )}

      {adding && <AddMember group={adding} onClose={() => setAdding(null)} onPick={userId => add(userId, adding.id)} />}

      {notice && (
        <div role="status" className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 flex items-center gap-2 rounded-full bg-[#111] px-4 py-2 text-[12.5px] text-white shadow-lg">
          <Check className="h-3.5 w-3.5 text-emerald-400" />{notice}
        </div>
      )}
    </div>
  );
}

/** Карточка группы: шапка, здоровье состава, ближайшая встреча, люди */
function GroupCard({ group: g, full, chatTitle, shown, hidden, onExpand, onAdd, onEdit, renderMember }: {
  group: Group; full: Group; chatTitle: string | null; shown: Member[]; hidden: number;
  onExpand: () => void; onAdd: () => void; onEdit: () => void; renderMember: (m: Member) => React.ReactNode;
}) {
  // Здоровье считаем по всему составу, а не по отфильтрованному
  const health = { active: 0, expiring: 0, expired: 0, none: 0 } as Record<MembershipState, number>;
  for (const m of full.memberships) health[membershipState(m.user.paidUntil)]++;
  const total = full.memberships.length;
  const [next, ...later] = g.events;

  return (
    <div className={`surface min-w-0 overflow-hidden ${!g.isActive ? "opacity-60" : ""}`}>
      <div className="p-3.5 sm:p-4 space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="break-words text-[15px] font-semibold leading-tight text-[#111]">
              {g.name}
              {!g.isActive && <span className="ml-2 align-middle text-[10.5px] font-normal rounded bg-black/5 px-1.5 py-0.5 text-[#636366]">выключена</span>}
            </h3>
            {/* Всё о группе одной строкой: город, куратор, чат, тег календаря */}
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11.5px] text-[#636366]">
              {g.city && <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3 text-[#86868b]" />{g.city}</span>}
              <span className="inline-flex items-center gap-1"><UserRound className="h-3 w-3 text-[#86868b]" />{g.curator?.name ?? <span className="text-[#86868b]">без куратора</span>}</span>
              {chatTitle && <span className="inline-flex items-center gap-1 min-w-0"><MessageCircle className="h-3 w-3 text-[#86868b] shrink-0" /><span className="truncate max-w-[160px]">{chatTitle}</span></span>}
              {g.calendarTag && <span className="text-[#86868b]">тег «{g.calendarTag}»</span>}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {g.isActive && (
              <button onClick={onAdd} title="Добавить резидента" aria-label={`Добавить в группу ${g.name}`}
                className="h-7 px-2 rounded-lg flex items-center gap-1 text-[11.5px] font-medium text-[#3f3f44] bg-black/[0.04] hover:bg-black/[0.08] hover:text-[#111]">
                <Plus className="h-3.5 w-3.5" />Добавить
              </button>
            )}
            <button onClick={onEdit} title="Настройки группы" aria-label={`Редактировать группу ${g.name}`}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-[#6e6e73] hover:bg-black/[0.05] hover:text-[#111]"><Pencil className="h-3.5 w-3.5" /></button>
          </div>
        </div>

        {g.description && <p className="text-[11.5px] text-[#4a4a4f] leading-snug line-clamp-2">{g.description}</p>}

        {/* Состав одной полосой: зелёный — оплачено, янтарный — истекает, красный — просрочено */}
        {total > 0 && (
          <div className="space-y-1">
            <div className="flex h-1.5 overflow-hidden rounded-full bg-black/[0.05]">
              {health.active > 0 && <div className="bg-emerald-500" style={{ width: `${(health.active / total) * 100}%` }} />}
              {health.expiring > 0 && <div className="bg-amber-400" style={{ width: `${(health.expiring / total) * 100}%` }} />}
              {health.expired > 0 && <div className="bg-red-500" style={{ width: `${(health.expired / total) * 100}%` }} />}
            </div>
            <p className="text-[11px] text-[#6e6e73] tabular-nums">
              {total} {plural(total, "человек", "человека", "человек")}
              {health.active > 0 && <> · <span className="text-emerald-700">{health.active} оплачено</span></>}
              {health.expiring > 0 && <> · <span className="text-amber-700">{health.expiring} истекает</span></>}
              {health.expired > 0 && <> · <span className="text-red-600">{health.expired} просрочено</span></>}
              {health.none > 0 && <> · {health.none} без членства</>}
            </p>
          </div>
        )}

        {next && (
          <div className="flex items-center gap-2 rounded-[10px] bg-black/[0.03] px-2.5 py-1.5">
            <Calendar className="h-3.5 w-3.5 shrink-0 text-[#6e6e73]" />
            <p className="min-w-0 text-[11.5px] text-[#3f3f44] truncate">
              <span className="font-medium text-[#111]">{fmtDateTime(next.date)}</span> · {next.title}
              {later.length > 0 && <span className="text-[#86868b]"> · ещё {later.length}</span>}
            </p>
          </div>
        )}
      </div>

      {shown.length === 0
        ? <p className="border-t border-black/[0.04] px-4 py-3 text-[11.5px] text-[#86868b]">Пока никого — нажмите «Добавить»</p>
        : (
          <ul className="border-t border-black/[0.04] divide-y divide-black/[0.04]">
            {shown.map(renderMember)}
          </ul>
        )}
      {hidden > 0 && (
        <button onClick={onExpand} className="flex w-full items-center justify-center gap-1 border-t border-black/[0.04] py-2 text-[12px] text-[#545458] hover:bg-black/[0.02] hover:text-[#111]">
          Показать ещё {hidden}<ChevronDown className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

/**
 * Строка резидента. Быстрые действия справа: «Продлить» видно сразу, если
 * членство истекает или просрочено, — это и есть задача куратора. Остальное
 * появляется по наведению; на телефоне наведения нет, там видно всегда
 */
function MemberRow({ m, also, onExtend, onGroups, onRemove }: {
  m: Member; also: Group[]; onExtend: () => void; onGroups: () => void; onRemove: () => void;
}) {
  const state = membershipState(m.user.paidUntil);
  const urgent = state === "expiring" || state === "expired";
  const iconBtn = "w-7 h-7 rounded-lg flex items-center justify-center text-[#86868b] hover:text-[#111] hover:bg-black/[0.05]";
  const name = fullName(m.user);

  return (
    <li className="group flex items-center gap-2 px-3.5 sm:px-4 py-2">
      <div className="min-w-0 flex-1">
        {/* Имя не сокращаем никогда: за ним сюда и приходят. Сжимается сфера */}
        <div className="flex flex-wrap items-baseline gap-x-1.5">
          <CardLink kind="user" id={m.user.id} title="Открыть карточку" className="text-[12.5px] font-medium text-[#111] hover:underline whitespace-nowrap text-left">
            {name}
          </CardLink>
          {m.user.bizField && <span className="text-[11px] text-[#6e6e73] truncate min-w-0 flex-1 basis-0">{m.user.bizField}</span>}
        </div>
        <p className="text-[10.5px] text-[#86868b] truncate">
          {m.user.paidUntil && state !== "none" && <>до {formatUntil(m.user.paidUntil)}</>}
          {m.user.paidUntil && also.length > 0 && " · "}
          {also.length > 0 && <>также: {also.map(o => o.name).join(", ")}</>}
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {m.user.stage === "onboarding" && <span className="text-[9.5px] rounded-full bg-teal-50 text-teal-700 px-1.5 py-px">внедрение</span>}
        <MembershipBadge paidUntil={m.user.paidUntil} />

        <div className={`flex items-center gap-0.5 ${urgent ? "" : "sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100"} transition-opacity`}>
          <button
            onClick={onExtend}
            title="Продлить членство"
            aria-label={`Продлить членство: ${name}`}
            className={`h-7 px-2 rounded-lg inline-flex items-center gap-1 text-[11.5px] font-medium transition-colors ${
              urgent ? "bg-[#111] text-white hover:bg-black" : "text-[#4a4a4f] hover:bg-black/[0.06] hover:text-[#111]"
            }`}
          >
            <RefreshCw className="h-3 w-3" />Продлить
          </button>
        </div>
        <div className="flex items-center gap-0.5 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity">
          {m.user.username && (
            <a href={`https://t.me/${m.user.username}`} target="_blank" rel="noreferrer" title="Написать в Telegram" aria-label={`Написать ${name} в Telegram`} className={iconBtn}>
              <Send className="h-3.5 w-3.5" />
            </a>
          )}
          <button onClick={onGroups} title="Группы резидента" aria-label={`Группы: ${name}`} className={iconBtn}><UsersRound className="h-3.5 w-3.5" /></button>
          <button onClick={onRemove} title="Убрать из группы" aria-label={`Убрать ${name} из группы`} className={`${iconBtn} hover:!text-red-600 hover:!bg-red-50`}><UserMinus className="h-3.5 w-3.5" /></button>
        </div>
      </div>
    </li>
  );
}

function plural(n: number, one: string, few: string, many: string) {
  const a = Math.abs(n) % 100, l = a % 10;
  if (a > 10 && a < 20) return many;
  if (l > 1 && l < 5) return few;
  if (l === 1) return one;
  return many;
}

/** Поиск резидента для добавления в группу — по списку резидентов */
function AddMember({ group, onClose, onPick }: { group: Group; onClose: () => void; onPick: (userId: string) => Promise<boolean> }) {
  const [list, setList] = useState<PickableResident[]>([]);
  const [picked, setPicked] = useState("");
  const [saving, setSaving] = useState(false);
  const inGroup = new Set(group.memberships.map(m => m.user.id));

  // Список небольшой — грузим целиком и ищем на месте, без запроса на каждую букву
  useEffect(() => {
    (async () => {
      const r = await fetch("/api/users");
      if (!r.ok) return;
      const d = await r.json();
      const users: Array<{ id: string; firstName: string; lastName: string | null; username: string | null; phone: string | null; bizField: string | null; status: string; isStaff: boolean }> =
        Array.isArray(d) ? d : d.users ?? [];
      setList(users
        .filter(u => u.status !== "blocked" && !u.isStaff)
        .map(u => ({
          id: u.id, firstName: u.firstName, lastName: u.lastName, username: u.username, phone: u.phone, bizField: u.bizField,
          ...(inGroup.has(u.id) ? { hint: "уже в группе", disabled: true } : {}),
        })));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group.id]);

  return (
    <Modal open onClose={onClose} title={`В группу «${group.name}»`}>
      <div className="space-y-3">
        <ResidentPicker residents={list} value={picked} onChange={id => setPicked(id)} autoFocus />
        <p className="text-[11.5px] text-[#6e6e73]">
          Резидент останется во всех своих группах. Здесь добавится ещё одна.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" disabled={saving} onClick={onClose}>Отмена</Button>
          <Button size="sm" disabled={!picked || saving} onClick={async () => {
            setSaving(true);
            try { await onPick(picked); } catch { alert("Не удалось добавить резидента — попробуйте ещё раз."); }
            finally { setSaving(false); }
          }}>{saving ? "Добавление…" : "Добавить"}</Button>
        </div>
      </div>
    </Modal>
  );
}

const HELP = [
  { icon: "🧩", title: "Три вида групп", body: "Мастермайнд — постоянный круг, городская — все резиденты города, особая — временная (поток, проект). Резидент может состоять в нескольких группах одновременно. Добавление и выход из каждой сохраняются в истории." },
  { icon: "🔄", title: "Быстрые действия", body: "У каждого резидента: «Продлить» членство, написать в Telegram, выбрать группы или убрать из этой группы. У кого членство истекает или просрочено, кнопка «Продлить» видна сразу, а сами они стоят в начале списка." },
  { icon: "🎯", title: "Фильтры", body: "«Пора продлевать» оставит только тех, у кого членство истекает в ближайшие 14 дней или уже просрочено, — по всем группам сразу." },
  { icon: "🔔", title: "Напоминания о встречах", body: "Мероприятие с выбранной группой или событие календаря с тегом группы — бот напомнит составу за день (включается в настройках воронки)." },
  { icon: "💬", title: "Чат группы", body: "Привяжите Telegram-чат, чтобы видеть, кто из состава в нём есть. Сами чаты — в разделе «Чаты Telegram»." },
];
