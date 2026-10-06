"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Users, UserPlus, RefreshCw, ChevronDown,
  AlertTriangle, CheckCircle, Hash, Plus, X, Crown, Trash2,
} from "lucide-react";
import { PageHelp } from "@/components/ui/page-help";

interface Group {
  id: string; chatId: string; title: string; type: string;
  memberCount: number; linkedCount: number; isActive: boolean; addedAt: string;
}

interface Member {
  id: string; telegramId: string; username: string | null;
  firstName: string; lastName: string | null;
  status: string; seenAt: string; isBot: boolean; userId: string | null;
  resident: { firstName: string; lastName: string | null; status: string } | null;
}

interface DupGroup {
  id: string; firstName: string; lastName: string | null;
  telegramId: string; username: string | null; isDuplicate: boolean;
}

export default function GroupsPage() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedGroup, setSelectedGroup] = useState<Group | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [membersError, setMembersError] = useState("");
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [addingMemberId, setAddingMemberId] = useState<string | null>(null);
  const [duplicates, setDuplicates] = useState<DupGroup[][]>([]);
  /** @username клубного бота — его добавляют в группу. Берём из настроек, а не зашиваем */
  const [clubBot, setClubBot] = useState("");
  const [mergingKeepId, setMergingKeepId] = useState<string | null>(null);

  // Ручное добавление группы
  const [showAddGroup, setShowAddGroup] = useState(false);
  const [newChatId, setNewChatId] = useState("");
  const [addingGroup, setAddingGroup] = useState(false);
  const [addGroupResult, setAddGroupResult] = useState("");

  /** Достаёт текст ошибки из ответа сервера */
  const reasonOf = async (res: Response): Promise<string> => {
    try {
      const data = await res.json();
      if (data?.error) return data.error;
    } catch { /* тело не JSON */ }
    return `HTTP ${res.status}`;
  };

  const load = async () => {
    setLoading(true); setError("");
    try {
      const [gRes, dRes, bRes] = await Promise.all([
        fetch("/api/groups"),
        fetch("/api/users/duplicates"),
        // Имя бота для инструкции: раньше в ней стоял старый бот, и люди
        // добавляли в группу того, кто уже не работает
        fetch("/api/bots"),
      ]);

      if (bRes.ok) {
        const bots: { username: string; isPrimary: boolean }[] = await bRes.json();
        const club = bots.find(b => b.isPrimary) ?? bots[0];
        if (club?.username) setClubBot(club.username);
      }

      if (gRes.status === 401) {
        setError("Сессия истекла — перезайдите в систему.");
        setLoading(false); return;
      }
      // Раньше любая ошибка превращалась в пустой список и надпись «Нет групп»
      if (!gRes.ok) {
        setError(`Не удалось загрузить группы: ${await reasonOf(gRes)}`);
        setLoading(false); return;
      }

      const g = await gRes.json();
      const d = dRes.ok ? await dRes.json() : { potentialDuplicates: [] };

      setGroups(Array.isArray(g) ? g : []);
      setDuplicates(d.potentialDuplicates || []);
    } catch (e) {
      setError(`Ошибка загрузки: ${e}`);
    }
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const loadMembers = async (group: Group) => {
    if (selectedGroup?.chatId === group.chatId) { setSelectedGroup(null); return; }
    setSelectedGroup(group);
    setLoadingMembers(true);
    setMembersError("");

    const res = await fetch(`/api/groups/${encodeURIComponent(group.chatId)}/members`);
    if (!res.ok) {
      // Раньше ошибка выглядела как «Нет данных об участниках»
      setMembersError(`Не удалось загрузить участников: ${await reasonOf(res)}`);
      setMembers([]);
      setLoadingMembers(false);
      return;
    }
    const data = await res.json();
    setMembers(Array.isArray(data) ? data.filter((m: Member) => !m.isBot) : []);
    setLoadingMembers(false);
  };

  const syncGroup = async (chatId: string) => {
    setSyncingId(chatId);
    const res = await fetch("/api/groups", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatId }),
    });
    const data = await res.json();
    setSyncingId(null);

    if (res.ok) {
      // Обновляем участников если группа открыта
      if (selectedGroup?.chatId === chatId) {
        loadMembers({ ...selectedGroup, chatId });
      }
      load();
    } else {
      alert(`Ошибка синхронизации: ${data.error}`);
    }
  };

  const deleteGroup = async (g: Group) => {
    if (!confirm(`Удалить группу «${g.title}»? Все данные об участниках группы будут удалены.`)) return;
    setDeletingId(g.chatId);
    const res = await fetch("/api/groups", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatId: g.chatId }),
    });
    const data = await res.json();
    setDeletingId(null);

    if (res.ok) {
      if (selectedGroup?.chatId === g.chatId) setSelectedGroup(null);
      load();
    } else {
      alert(`Ошибка удаления: ${data.error}`);
    }
  };

  const addGroupManually = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChatId.trim()) return;
    setAddingGroup(true); setAddGroupResult("");

    const res = await fetch("/api/groups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatId: newChatId.trim() }),
    });
    const data = await res.json();
    setAddingGroup(false);

    if (res.ok) {
      setAddGroupResult(`✅ Добавлено: ${data.group.title} · Синхронизировано ${data.syncedAdmins} администраторов`);
      setNewChatId("");
      load();
    } else {
      setAddGroupResult(`❌ ${data.error}`);
    }
  };

  const addAsResident = async (member: Member) => {
    if (!selectedGroup) return;
    setAddingMemberId(member.telegramId);

    const res = await fetch(`/api/groups/${encodeURIComponent(selectedGroup.chatId)}/members`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ telegramId: member.telegramId }),
    });
    const data = await res.json().catch(() => null);
    setAddingMemberId(null);

    if (res.ok) {
      if (data.alreadyResident) {
        alert(`ℹ️ ${member.firstName} уже был резидентом — карточка привязана к участнику группы.`);
      } else if (data.duplicates?.length > 0) {
        alert(`✅ Добавлен!\n⚠️ Возможный дубль: ${data.duplicates[0].firstName} ${data.duplicates[0].lastName || ""}`);
      }
      // Обновляем список
      setMembers(prev => prev.map(m =>
        m.telegramId === member.telegramId
          ? { ...m, userId: data.user.id, resident: data.user }
          : m
      ));
      load();
    } else {
      alert(`Не удалось добавить в клуб\n\n${data?.error ?? `HTTP ${res.status}`}`);
    }
  };

  /**
   * Объединяет группу дублей в выбранную карточку.
   * Какую оставить — решает админ: выживает её Telegram ID, и именно по нему
   * бот дальше узнаёт человека, поэтому выбор нельзя делать за него.
   */
  const mergeInto = async (keep: DupGroup, group: DupGroup[]) => {
    const others = group.filter(u => u.id !== keep.id);
    if (others.length === 0) return;

    const name = (u: DupGroup) => `${u.firstName} ${u.lastName || ""}`.trim();
    const tg = (u: DupGroup) => u.telegramId ? `TG ${u.telegramId}` : "без Telegram ID";
    const ok = confirm(
      `Останется: ${name(keep)}, ${tg(keep)}\n\n` +
      `Будет удалено:\n${others.map(u => `• ${name(u)}, ${tg(u)}`).join("\n")}\n\n` +
      `Вся история удаляемых карточек — диалоги, записи, платежи, задачи, группы, членство, документы — ` +
      `перейдёт к оставшейся. Пустые поля оставшейся карточки (телефон, ИНН, Telegram ID и др.) дополнятся из удаляемых. Продолжить?`
    );
    if (!ok) return;

    setMergingKeepId(keep.id);
    for (const other of others) {
      const res = await fetch("/api/users/duplicates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keepId: keep.id, deleteId: other.id }),
      });
      if (!res.ok) {
        alert(`Не удалось объединить с «${name(other)}»\n\n${await reasonOf(res)}`);
        break;
      }
    }
    setMergingKeepId(null);
    load();
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-heading font-bold text-[22px] text-[#111] tracking-[-0.02em]">Группы и участники</h1>
            <PageHelp
              title="Группы и участники"
              description="Управление Telegram-группами клуба и их участниками. Система автоматически отслеживает кто состоит в группах."
              sections={[
                { icon: "➕", title: "Добавить группу", body: "Добавьте Telegram-группу вручную указав её ID (начинается с -100...). Бот должен быть участником группы." },
                { icon: "🔄", title: "Синхронизация", body: "Нажмите «Синхронизировать» чтобы обновить список участников из Telegram в реальном времени." },
                { icon: "👥", title: "Участники", body: "Нажмите на группу чтобы увидеть всех её участников и их статус в базе резидентов." },
                { icon: "⚠️", title: "Дубли", body: "Система автоматически находит возможные дубли — участников которые могут быть одним человеком с разными аккаунтами." },
              ]}
            />
          </div>
          <p className="text-[12px] text-[#999] mt-0.5">{groups.length} групп · {duplicates.length} возможных дублей</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setShowAddGroup(s => !s)} className="gap-1.5">
            <Plus className="h-3.5 w-3.5" />Добавить группу
          </Button>
          <Button variant="outline" size="sm" onClick={load} disabled={loading} className="gap-1.5">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Обновить
          </Button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-100 rounded-xl px-4 py-3 text-[12px] text-red-600 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />{error}
        </div>
      )}

      {/* Инструкция */}
      <div className="bg-black/[0.03] border border-black/6 rounded-2xl p-4 text-[12px] text-[#666] space-y-1">
        <p className="font-medium text-[#333] mb-1.5">📱 Как подключить группу:</p>
        {/* grid-flow-col + rows-3 держит порядок 1,2,3 в левой колонке и 4,5,6 в правой,
            а на узком экране пункты идут подряд 1→6 */}
        <div className="grid sm:grid-flow-col sm:grid-rows-3 sm:grid-cols-2 gap-x-6 gap-y-0.5">
          <p><span className="text-[#bbb] mr-1.5">1.</span>Добавьте <code className="bg-black/6 px-1 rounded">{clubBot ? `@${clubBot}` : "клубного бота"}</code> в группу</p>
          <p><span className="text-[#bbb] mr-1.5">2.</span>Дайте права администратора</p>
          <p><span className="text-[#bbb] mr-1.5">3.</span>Нажмите «Добавить группу» → вставьте Chat ID</p>
          <p><span className="text-[#bbb] mr-1.5">4.</span>Кнопка «Админы» → подтянет администраторов группы</p>
          <p><span className="text-[#bbb] mr-1.5">5.</span>Кнопка «В клуб» → добавить как резидента</p>
          <p><span className="text-[#bbb] mr-1.5">6.</span>Chat ID группы: перешлите сообщение из неё боту @userinfobot</p>
        </div>
        <p className="text-[11px] text-[#999] pt-1">
          Остальные участники добавляются сами, когда пишут в группу — полный список Telegram ботам не отдаёт.
        </p>
      </div>

      {/* Ручное добавление группы */}
      {showAddGroup && (
        <div className="surface p-4 shadow-[0_1px_3px_rgba(0,0,0,0.06),0_4px_16px_rgba(0,0,0,0.04)]">
          <div className="flex items-center justify-between mb-3">
            <p className="font-semibold text-[13px] text-[#111]">Добавить группу вручную</p>
            <button onClick={() => setShowAddGroup(false)} className="w-6 h-6 flex items-center justify-center rounded-full bg-black/5 hover:bg-black/10">
              <X className="h-3 w-3 text-[#666]" />
            </button>
          </div>
          <form onSubmit={addGroupManually} className="flex gap-2">
            <Input
              value={newChatId}
              onChange={e => setNewChatId(e.target.value)}
              placeholder="Chat ID группы (например: -1001957686017)"
              className="flex-1"
            />
            <Button type="submit" size="sm" disabled={addingGroup || !newChatId.trim()} className="shrink-0">
              {addingGroup
                ? <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                : <Plus className="h-3.5 w-3.5" />}
              Добавить
            </Button>
          </form>
          {addGroupResult && (
            <p className={`text-[12px] mt-2 ${addGroupResult.startsWith("✅") ? "text-emerald-600" : "text-red-500"}`}>
              {addGroupResult}
            </p>
          )}
          <p className="text-[11px] text-[#bbb] mt-2">
            Как узнать Chat ID: напишите <code className="bg-black/5 px-1 rounded">@userinfobot</code> в Telegram, перешлите туда любое сообщение из группы.
            Или напишите <code className="bg-black/5 px-1 rounded">/start</code> боту в группе и скопируйте ID из адресной строки.
          </p>
        </div>
      )}

      {/* Список групп */}
      {loading ? (
        <div className="flex justify-center py-12">
          <div className="w-6 h-6 rounded-full border-2 border-[#111] border-t-transparent animate-spin" />
        </div>
      ) : groups.length === 0 ? (
        <div className="surface p-10 text-center text-[#ccc] shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
          <Hash className="h-8 w-8 mx-auto mb-2" />
          <p className="text-[13px] text-[#999]">Нет подключённых групп</p>
          <p className="text-[11px] mt-1">Добавьте бота в группу или введите Chat ID вручную</p>
        </div>
      ) : (
        <div className="space-y-2">
          {groups.map(g => (
            <div key={g.chatId} className="surface overflow-hidden">
              {/* Group header */}
              <div className="flex items-center gap-3 px-4 py-3.5">
                <div className="w-9 h-9 rounded-xl bg-black/6 flex items-center justify-center shrink-0">
                  <Hash className="h-4 w-4 text-[#888]" />
                </div>
                <div className="flex-1 min-w-0 cursor-pointer" onClick={() => loadMembers(g)}>
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-medium text-[13px] text-[#111] truncate">{g.title}</p>
                    <Badge variant={g.isActive ? "success" : "destructive"}>
                      {g.isActive ? "Активна" : "Неактивна"}
                    </Badge>
                    <Badge variant="secondary">{g.type}</Badge>
                  </div>
                  <p className="text-[11px] text-[#999] mt-0.5">
                    ID: <code className="bg-black/5 px-1 rounded text-[10px]">{g.chatId}</code>
                    {" · "}👥 {g.memberCount} в базе · ✅ {g.linkedCount} резидентов
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    size="sm" variant="outline"
                    onClick={() => syncGroup(g.chatId)}
                    disabled={syncingId === g.chatId}
                    className="h-7 text-[11px] gap-1"
                  >
                    <RefreshCw className={`h-3 w-3 ${syncingId === g.chatId ? "animate-spin" : ""}`} />
                    Админы
                  </Button>
                  <button
                    onClick={() => deleteGroup(g)}
                    disabled={deletingId === g.chatId}
                    className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-red-50 transition-colors disabled:opacity-50"
                  >
                    {deletingId === g.chatId
                      ? <div className="w-3.5 h-3.5 rounded-full border-2 border-red-300 border-t-transparent animate-spin" />
                      : <Trash2 className="h-3.5 w-3.5 text-red-400" />}
                  </button>
                  <button onClick={() => loadMembers(g)}>
                    <ChevronDown className={`h-4 w-4 text-[#ccc] transition-transform duration-200 ${selectedGroup?.chatId === g.chatId ? "rotate-180" : ""}`} />
                  </button>
                </div>
              </div>

              {/* Members list */}
              {selectedGroup?.chatId === g.chatId && (
                <div className="border-t border-black/[0.05]">
                  {loadingMembers ? (
                    <div className="flex justify-center py-6">
                      <div className="w-5 h-5 rounded-full border-2 border-[#111] border-t-transparent animate-spin" />
                    </div>
                  ) : membersError ? (
                    <div className="px-4 py-5 flex items-center gap-2 text-[12px] text-red-600">
                      <AlertTriangle className="h-4 w-4 shrink-0" />{membersError}
                    </div>
                  ) : members.length === 0 ? (
                    <div className="px-4 py-6 text-center">
                      <p className="text-[12px] text-[#999] mb-1">Пока никого нет</p>
                      <p className="text-[11px] text-[#bbb] mb-2 max-w-md mx-auto">
                        Telegram не отдаёт ботам полный список участников. Кнопка ниже подтянет администраторов,
                        остальные появятся сами, как только напишут в группу.
                      </p>
                      <Button size="sm" variant="outline" onClick={() => syncGroup(g.chatId)} className="gap-1.5">
                        <RefreshCw className="h-3.5 w-3.5" />
                        Загрузить администраторов
                      </Button>
                    </div>
                  ) : (
                    <>
                      <div className="px-4 py-2 bg-black/[0.02] flex items-center justify-between border-b border-black/[0.04]">
                        <p className="text-[11px] text-[#888]">
                          {members.length} участников · {members.filter(m => m.userId).length} привязаны к клубу
                        </p>
                        <p className="text-[10px] text-[#bbb]">Кнопка «В клуб» добавляет как резидента</p>
                      </div>
                      <div className="divide-y divide-black/[0.04] max-h-96 overflow-y-auto">
                        {members.map(m => (
                          <div key={m.telegramId} className="flex items-center gap-3 px-4 py-2.5 hover:bg-black/[0.015]">
                            <div className={`w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-semibold shrink-0 ${m.userId ? "bg-emerald-100 text-emerald-700" : "bg-black/6 text-[#666]"}`}>
                              {m.firstName[0]}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-1.5">
                                <p className="text-[12.5px] font-medium text-[#111] truncate">
                                  {m.firstName} {m.lastName}
                                </p>
                                {(m.status === "admin" || m.status === "creator") && (
                                  <Crown className="h-3 w-3 text-amber-500 shrink-0" />
                                )}
                              </div>
                              <p className="text-[10.5px] text-[#999]">
                                {m.username ? `@${m.username} · ` : ""}
                                TG: {m.telegramId}
                              </p>
                            </div>
                            <div className="shrink-0">
                              {m.userId ? (
                                <span className="flex items-center gap-1 text-[11px] text-emerald-600 font-medium">
                                  <CheckCircle className="h-3.5 w-3.5" />
                                  {m.resident?.firstName}
                                </span>
                              ) : (
                                <button
                                  onClick={() => addAsResident(m)}
                                  disabled={addingMemberId === m.telegramId}
                                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#111] text-white text-[11px] font-medium hover:bg-[#222] transition-colors disabled:opacity-50"
                                >
                                  {addingMemberId === m.telegramId
                                    ? <div className="w-3 h-3 rounded-full border-2 border-white border-t-transparent animate-spin" />
                                    : <UserPlus className="h-3 w-3" />}
                                  В клуб
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Дубли */}
      {duplicates.length > 0 && (
        <div>
          <div className="flex items-center gap-2 mb-3">
            <AlertTriangle className="h-4 w-4 text-amber-500" />
            <p className="font-semibold text-[13px] text-[#111]">
              Возможные дубли ({duplicates.length} групп)
            </p>
          </div>
          <div className="space-y-2">
            {duplicates.map((group, i) => (
              <div key={i} className="bg-amber-50/70 border border-amber-100 rounded-2xl p-4">
                <p className="text-[11px] text-amber-700 font-medium mb-2">
                  Похожие записи: {group[0].firstName} {group[0].lastName} — выберите, какую карточку оставить
                </p>
                <div className="space-y-1.5">
                  {group.map((u) => (
                    <div key={u.id} className="flex items-center gap-3 bg-white/80 rounded-xl px-3 py-2">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-[12px] font-medium text-[#111]">{u.firstName} {u.lastName}</p>
                          {u.isDuplicate && <Badge variant="warning">дубль</Badge>}
                        </div>
                        <p className="text-[10.5px] text-[#999]">
                          TG: {u.telegramId}{u.username ? ` · @${u.username}` : ""}
                        </p>
                      </div>
                      {/* Выбор оставляемой карточки за админом: её Telegram ID останется рабочим */}
                      <button
                        onClick={() => mergeInto(u, group)}
                        disabled={!!mergingKeepId}
                        title={`Оставить эту карточку (TG ${u.telegramId}), остальные удалить с переносом истории`}
                        className="shrink-0 text-[11px] text-[#111] border border-black/15 hover:bg-black/[0.04] px-2.5 py-1.5 rounded-xl font-medium transition-colors disabled:opacity-50"
                      >
                        {mergingKeepId === u.id
                          ? <div className="w-3 h-3 rounded-full border border-[#111] border-t-transparent animate-spin" />
                          : "Оставить эту"}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
