"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { UsersRound, Plus, Pencil, Calendar, Loader2, Search } from "lucide-react";
import { CardLink, useCards } from "@/components/admin/pipeline/card-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Modal } from "@/components/ui/modal";
import { PageHelp } from "@/components/ui/page-help";
import { MembershipBadge } from "@/components/ui/membership-badge";
import { ResidentPicker, type PickableResident } from "@/components/admin/resident-picker";
import { ResidentGroups } from "@/components/admin/resident-groups";
import { GROUP_KINDS, fmtDateTime, reasonOf } from "@/components/admin/pipeline/types";

interface Member { id: string; from: string; user: { id: string; firstName: string; lastName: string | null; username: string | null; phone: string | null; stage: string; paidUntil: string | null; bizField: string | null; telegramId: string | null } }
interface Group {
  id: string; name: string; kind: string; city: string; description: string; curatorId: string | null; telegramChatId: string | null; calendarTag: string; isActive: boolean;
  curator: { id: string; name: string } | null;
  memberships: Member[];
  events: Array<{ id: string; title: string; date: string }>;
}
interface Admin { id: string; name: string }
interface Chat { chatId: string; title: string }

const EMPTY = { name: "", kind: "mastermind", city: "", description: "", curatorId: "", telegramChatId: "", calendarTag: "" };

/**
 * Группы клуба: состав, куратор, чат, ближайшие встречи.
 * Резидент может одновременно состоять в нескольких группах; история сохраняется.
 */
export default function ClubGroupsPage() {
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [chats, setChats] = useState<Chat[]>([]);
  const [admins, setAdmins] = useState<Admin[]>([]);
  const [editing, setEditing] = useState<Partial<Group> | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [managing, setManaging] = useState<Member["user"] | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const [adding, setAdding] = useState<Group | null>(null);

  const load = useCallback(() => Promise.all([fetch("/api/club-groups"), fetch("/api/staff")]).then(async ([g, a]) => {
    if (g.ok) { const d = await g.json(); setGroups(d.groups); setChats(d.chats); }
    if (a.ok) { const d = await a.json(); setAdmins(Array.isArray(d) ? d : d.admins ?? []); }
  }), []);
  const { version, reload } = useCards();
  useEffect(() => { load(); }, [load, version]);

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

  const [search, setSearch] = useState("");
  const groupsByUser = useMemo(() => {
    const result = new Map<string, Group[]>();
    for (const group of groups ?? []) for (const member of group.memberships) {
      result.set(member.user.id, [...(result.get(member.user.id) ?? []), group]);
    }
    return result;
  }, [groups]);

  /**
   * Поиск ищет и по группе, и по людям в ней: «где сидит Иванов?» — самый
   * частый вопрос к этой странице. Найденные по человеку группы показывают
   * в составе только совпавших, чтобы имя не приходилось искать глазами
   */
  const visible = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (...f: Array<string | null | undefined>) =>
      words.length === 0 || words.every(w => f.filter(Boolean).join(" ").toLowerCase().includes(w));

    return (groups ?? [])
      .filter(g => showInactive || g.isActive)
      .map(g => {
        if (words.length === 0) return g;
        const byGroup = hit(g.name, g.city, g.curator?.name, g.description);
        const members = g.memberships.filter(m => hit(m.user.firstName, m.user.lastName, m.user.bizField, m.user.username, m.user.phone));
        if (!byGroup && members.length === 0) return null;
        return byGroup ? g : { ...g, memberships: members };
      })
      .filter((g): g is Group => g !== null);
  }, [groups, showInactive, search]);

  if (!groups) return <div className="flex justify-center py-20"><Loader2 className="h-6 w-6 animate-spin text-[#bbb]" /></div>;

  return (
    <div className="space-y-3">
      {/* Заголовок и поиск в одной строке: страница — про список, а не про шапку */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2 mr-auto">
          <UsersRound className="h-4.5 w-4.5 text-[#111]" />
          <h1 className="font-heading font-bold text-[18px] text-[#111] tracking-[-0.02em]">Группы клуба</h1>
          <PageHelp title="Группы клуба" description="Мастермайнды, городские и особые группы: кто в какой, кто ведёт, когда встречи." sections={HELP} />
        </div>
        <div className="relative w-full sm:w-[260px] order-last sm:order-none">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#bbb]" />
          <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Группа или резидент…" className="pl-8 h-8 text-[12.5px]" />
        </div>
        <label className="text-[11.5px] text-[#888] flex items-center gap-1.5"><input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} />выключенные</label>
        <Button size="sm" onClick={openNew}><Plus className="h-3.5 w-3.5" />Группа</Button>
      </div>

      {visible.length === 0 && search && (
        <div className="surface p-8 text-center text-[13px] text-[#888]">По запросу «{search}» ничего не нашлось</div>
      )}
      {visible.length === 0 && !search && (
        <div className="surface p-8 text-center text-[13px] text-[#888]">Групп пока нет. Заведите первую — и резидентов можно будет распределять на доске и в карточках.</div>
      )}

      <div className="grid items-start gap-3 xl:grid-cols-2">
        {visible.map(g => (
          <div key={g.id} className={`surface min-w-0 p-3 sm:p-3.5 space-y-2 ${!g.isActive ? "opacity-60" : ""}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="break-words text-[14.5px] font-semibold leading-tight text-[#111]">{g.name}</h2>
                {/* Всё о группе одной строкой: вид, город, куратор, чат, тег календаря */}
                <p className="text-[11px] text-[#888] leading-snug">
                  {GROUP_KINDS[g.kind] ?? g.kind}{g.city && ` · ${g.city}`}{g.curator && ` · ${g.curator.name}`}
                  {g.telegramChatId && ` · ${chats.find(c => c.chatId === g.telegramChatId)?.title ?? "чат"}`}
                  {g.calendarTag && ` · тег «${g.calendarTag}»`}
                  {!g.isActive && " · выключена"}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <span className="text-[11px] text-[#aeaeb2] tabular-nums">{g.memberships.length}</span>
                {g.isActive && (
                  <button onClick={() => setAdding(g)} title="Добавить резидента" aria-label={`Добавить в группу ${g.name}`}
                    className="w-6 h-6 rounded-lg flex items-center justify-center text-[#999] hover:bg-black/[0.05] hover:text-[#111]"><Plus className="h-3.5 w-3.5" /></button>
                )}
                <button onClick={() => openEdit(g)} aria-label={`Редактировать группу ${g.name}`} className="w-6 h-6 rounded-lg flex items-center justify-center text-[#999] hover:bg-black/[0.05] hover:text-[#111]"><Pencil className="h-3.5 w-3.5" /></button>
              </div>
            </div>

            {g.description && <p className="text-[11.5px] text-[#666] leading-snug line-clamp-2">{g.description}</p>}

            {g.events.length > 0 && (
              <div className="rounded-[8px] bg-black/[0.03] px-2.5 py-1.5 space-y-0.5">
                {g.events.map(e => (
                  <p key={e.id} className="text-[11px] text-[#555] truncate">
                    <Calendar className="h-2.5 w-2.5 inline-block mr-1 -mt-px text-[#aeaeb2]" />{fmtDateTime(e.date)} · {e.title}
                  </p>
                ))}
              </div>
            )}

            {g.memberships.length === 0
              ? <p className="text-[11.5px] text-[#bbb]">Пока никого</p>
              : (
                <ul className="divide-y divide-black/[0.04] -mx-1">
                  {g.memberships.map(m => {
                    const also = groupsByUser.get(m.user.id)?.filter(other => other.id !== g.id) ?? [];
                    return (
                      // Одна строка на человека: имя и сфера слева, метки и кнопки справа.
                      // Кнопки появляются по наведению — на 15 человек иконки шумели сильнее данных
                      <li key={m.id} className="group flex items-center gap-2 px-1 py-1.5">
                        <div className="min-w-0 flex-1">
                          {/* Имя не сокращаем никогда: за ним сюда и приходят.
                              Сжимается и обрезается сфера, а на узкой карточке
                              она уходит под имя, а не выталкивает его */}
                          <div className="flex flex-wrap items-baseline gap-x-1.5">
                            {/* Имя открывает карточку поверх групп: правки и
                                стадия — на месте, список групп не теряется */}
                            <CardLink kind="user" id={m.user.id} title="Открыть карточку" className="text-[12.5px] font-medium text-[#111] hover:underline whitespace-nowrap text-left">
                              {m.user.firstName} {m.user.lastName ?? ""}
                            </CardLink>
                            {m.user.bizField && <span className="text-[11px] text-[#999] truncate min-w-0 flex-1 basis-0">{m.user.bizField}</span>}
                          </div>
                          {also.length > 0 && (
                            <p className="text-[10.5px] text-[#aeaeb2] truncate">также: {also.map(o => o.name).join(", ")}</p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {m.user.stage === "onboarding" && <span className="text-[9.5px] rounded-full bg-teal-50 text-teal-700 px-1.5 py-px">внедрение</span>}
                          <MembershipBadge paidUntil={m.user.paidUntil} />
                          <button onClick={() => setManaging(m.user)} title="Выбрать группы резидента" aria-label={`Группы: ${m.user.firstName} ${m.user.lastName ?? ""}`} className="w-6 h-6 rounded-lg flex items-center justify-center text-[#aeaeb2] hover:text-[#111] hover:bg-black/[0.05] opacity-0 group-hover:opacity-100 focus:opacity-100"><UsersRound className="h-3 w-3" /></button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
          </div>
        ))}
      </div>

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
            <p className="text-[11px] text-[#aaa] mt-1">Событие внешнего календаря с этим словом в названии считается встречей группы — бот напомнит её составу.</p>
          </div>
          <div className="flex justify-between items-center pt-1">
            {editing?.id ? (
              <button onClick={() => json("PATCH", `/api/club-groups/${editing.id}`, { isActive: !editing.isActive }).then(() => { setEditing(null); load(); })} className="text-[12px] text-[#888] hover:text-[#111]">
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

      <Modal open={!!managing} onClose={() => setManaging(null)} title={managing ? `Группы: ${managing.firstName} ${managing.lastName ?? ""}` : "Группы резидента"}>
        {managing && <ResidentGroups userId={managing.id} groups={groups}
          selected={groupsByUser.get(managing.id) ?? []} onChanged={refreshMembers} />}
      </Modal>

      {adding && <AddMember group={adding} onClose={() => setAdding(null)} onPick={userId => add(userId, adding.id)} />}
    </div>
  );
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
        <p className="text-[11.5px] text-[#8e8e93]">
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
  { icon: "🔔", title: "Напоминания о встречах", body: "Мероприятие с выбранной группой или событие календаря с тегом группы — бот напомнит составу за день (включается в настройках воронки)." },
  { icon: "💬", title: "Чат группы", body: "Привяжите Telegram-чат, чтобы видеть, кто из состава в нём есть. Сами чаты — в разделе «Чаты Telegram»." },
];
