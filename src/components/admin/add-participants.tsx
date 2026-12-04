"use client";

import { useEffect, useMemo, useState } from "react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Search, Check, Loader2, AlertTriangle } from "lucide-react";
import { seatsLeft, hasSeatLimit } from "@/lib/event-input";
import { notify as toast } from "@/components/ui/feedback";

/**
 * Ручная запись резидентов на мероприятие.
 *
 * Участник мог появиться только сам, через бота, — а половина записей случается
 * не там: человек сказал на встрече, написал в личку, заплатил наличными.
 * Выбор пачкой: после общего сбора менеджер вносит сразу десяток человек.
 */

interface Resident {
  id: string; firstName: string; lastName: string | null;
  username: string | null; phone: string | null; telegramId: string | null;
  status: string; bizField: string | null;
}

export interface ParticipantsEvent {
  id: string; title: string; maxParticipants: number;
}

const emptyGuest = { firstName: "", lastName: "", phone: "", note: "" };

interface Result {
  added: string[]; updated: string[];
  skipped: Array<{ name: string; reason: string }>;
  notified: number; notifyErrors: string[];
  /** Гостя в боте нет — строку про уведомления ему показывать незачем */
  guest?: boolean;
}

export function AddParticipants({
  event,
  registrations,
  guests: eventGuests,
  onClose,
  onDone,
  walkIn = false,
}: {
  /** null — окно закрыто */
  event: ParticipantsEvent | null;
  /** Кто уже записан на это мероприятие и с каким статусом */
  registrations: Array<{ userId: string; status: string; walkIn?: boolean; attended?: boolean | null }>;
  /** Гости этого мероприятия: места они занимают наравне с резидентами */
  guests: Array<{ status: string; walkIn?: boolean }>;
  onClose: () => void;
  /** Вызывается после записи — страница перечитывает список */
  onDone: () => void;
  /**
   * «Пришли без записи»: вносим после начала, у каждого сразу «был». Места
   * не занимают, уведомлений нет. Кто записывался — просто отмечается «был»
   */
  walkIn?: boolean;
}) {
  const [residents, setResidents] = useState<Resident[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState<"paid" | "pending">("paid");
  const [notify, setNotify] = useState(true);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  /** Гость — человек не из клуба: его нет ни в боте, ни в списке резидентов */
  const [source, setSource] = useState<"club" | "guest">("club");
  const [guest, setGuest] = useState(emptyGuest);

  const open = !!event;

  useEffect(() => {
    if (!open) return;
    // Каждое открытие начинаем с чистого листа: прошлый выбор к другому
    // мероприятию отношения не имеет
    setPicked(new Set());
    setSearch("");
    setResult(null);
    setStatus("paid");
    setSource("club");
    setGuest(emptyGuest);
    setLoading(true);
    fetch("/api/events/residents")
      .then(r => (r.ok ? r.json() : []))
      .then((data: Resident[]) => setResidents(Array.isArray(data) ? data : []))
      .catch(() => setResidents([]))
      .finally(() => setLoading(false));
  }, [open]);

  const statusByUser = useMemo(
    () => new Map(registrations.map(r => [r.userId, r.status])),
    [registrations]
  );

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return residents
      .filter(u => u.status !== "blocked")
      .filter(u =>
        !q ||
        `${u.firstName} ${u.lastName ?? ""}`.toLowerCase().includes(q) ||
        (u.username ?? "").toLowerCase().includes(q) ||
        (u.phone ?? "").includes(q) ||
        (u.bizField ?? "").toLowerCase().includes(q)
      )
      // Наверх — тех, кого ещё нет в списке участников: их и ищут
      .sort((a, b) => Number(!!statusByUser.get(a.id)) - Number(!!statusByUser.get(b.id)));
  }, [residents, search, statusByUser]);

  if (!event) return null;

  // Пришедшие без записи мест не занимают
  const alreadyPaid =
    registrations.filter(r => r.status === "paid" && !r.walkIn).length +
    eventGuests.filter(g => g.status === "paid" && !g.walkIn).length;
  const left = seatsLeft(event.maxParticipants, alreadyPaid);
  // Тех, кто уже подтверждён, второй раз не считаем — место за ними
  const adding = [...picked].filter(id => statusByUser.get(id) !== "paid").length;
  const needed = source === "club" ? adding : 1;
  // Мест не хватает — менеджер всё равно может записать: сверх лимита
  const overLimit = !walkIn && status === "paid" && left !== null && needed > left;
  const regByUser = new Map(registrations.map(r => [r.userId, r]));

  const toggle = (id: string) =>
    setPicked(prev => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const addGuest = async () => {
    setSaving(true);
    const res = await fetch(`/api/events/${event.id}/guests`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...guest, status, walkIn, overLimit }),
    });
    setSaving(false);

    if (!res.ok) {
      const data = await res.json().catch(() => null);
      toast(`Не удалось записать гостя\n\n${data?.error ?? `HTTP ${res.status}`}`);
      return;
    }
    const name = `${guest.firstName} ${guest.lastName}`.trim();
    const saved = await res.json().catch(() => null);
    setGuest(emptyGuest);
    setResult(saved?.registeredBefore
      ? { added: [], updated: [`${name} (гость) — записывался, отмечен «был»`], skipped: [], notified: 0, notifyErrors: [], guest: true }
      : { added: [`${name} (гость)`], updated: [], skipped: [], notified: 0, notifyErrors: [], guest: true });
    onDone();
  };

  const submit = async () => {
    setSaving(true);
    const res = await fetch("/api/registrations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventId: event.id, userIds: [...picked], status, notify: notify && !walkIn, walkIn, overLimit }),
    });
    setSaving(false);

    if (!res.ok) {
      const data = await res.json().catch(() => null);
      toast(`Не удалось записать\n\n${data?.error ?? `HTTP ${res.status}`}`);
      return;
    }
    setResult(await res.json());
    // Список участников на странице перечитываем сразу, окно оставляем открытым:
    // в нём итог отправки уведомлений, и закрывать его за менеджера рано
    onDone();
  };

  return (
    <Modal open={open} onClose={onClose} title={`${walkIn ? "Пришли без записи" : "Добавить участников"} · ${event.title}`} width="lg">
      {result ? (
        <div className="space-y-3">
          <div className="flex items-start gap-2 rounded-[12px] border border-emerald-100 bg-emerald-50 px-3 py-2.5">
            <Check className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
            <div className="text-[13px] text-emerald-800 space-y-0.5">
              {result.added.length > 0 && <p>{walkIn ? "Отмечены «был» без записи" : "Записано"}: {result.added.join(", ")}</p>}
              {result.updated.length > 0 && <p>Статус изменён: {result.updated.join(", ")}</p>}
              {result.added.length === 0 && result.updated.length === 0 && <p>Список участников не изменился.</p>}
              {notify && !walkIn && !result.guest && (
                <p className="text-emerald-700">Уведомлений отправлено: {result.notified}</p>
              )}
            </div>
          </div>

          {(result.skipped.length > 0 || result.notifyErrors.length > 0) && (
            <div className="flex items-start gap-2 rounded-[12px] border border-amber-200 bg-amber-50/70 px-3 py-2.5">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="text-[12px] text-amber-900 space-y-1">
                {result.skipped.map((s, i) => <p key={`s${i}`}>{s.name} — {s.reason}</p>)}
                {/* Запись прошла, а сообщение не дошло — менеджер должен узнать
                    об этом здесь, а не от резидента на входе */}
                {result.notifyErrors.map((e, i) => <p key={`e${i}`}>Не уведомлён: {e}</p>)}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setResult(null)}>Добавить ещё</Button>
            <Button size="sm" onClick={onClose}>Готово</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Участник не обязан быть резидентом: на встречу приходят друзья
              резидентов, партнёры и приглашённые спикеры */}
          <div className="flex gap-1.5">
            {([["club", "Из клуба"], ["guest", "Гость не из клуба"]] as const).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setSource(key)}
                className={`px-2.5 py-1.5 rounded-lg text-[12px] font-medium transition-colors ${
                  source === key ? "bg-[#111] text-white" : "bg-black/[0.04] text-[#4a4a4f] hover:bg-black/[0.07]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {walkIn ? (
            <p className="text-[12px] text-[#636366] leading-relaxed">
              Кто пришёл, не записавшись: у каждого сразу отметка «был», места они не занимают и
              в явку записавшихся не идут. Так видно поимённо, кто часто приходит без записи.
              Если человек всё-таки записывался — он просто отметится «был» в основном списке.
            </p>
          ) : (
          <div className="flex flex-wrap items-center gap-2">
            {([["paid", "Участвует"], ["pending", "Ждёт оплаты"]] as const).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setStatus(key)}
                className={`px-2.5 py-1.5 rounded-lg text-[12px] font-medium transition-colors ${
                  status === key ? "bg-[#111] text-white" : "bg-black/[0.04] text-[#4a4a4f] hover:bg-black/[0.07]"
                }`}
              >
                {label}
              </button>
            ))}
            <span className="text-[12px] text-[#6e6e73]">
              {status === "paid"
                ? "Сразу в списке участников"
                : "Попадёт в «Ожидают подтверждения» — как заявка из бота"}
            </span>
          </div>
          )}

          {!walkIn && hasSeatLimit(event.maxParticipants) && (
            <p className={`text-[12px] ${overLimit ? "text-amber-700" : "text-[#636366]"}`}>
              Свободно мест: {left} из {event.maxParticipants}
              {source === "club" && adding > 0 ? ` · выбрано ${adding}` : ""}
              {overLimit ? " — мест не хватает: запишем сверх лимита, сам лимит не изменится" : ""}
            </p>
          )}

          {source === "guest" ? (
            <div className="space-y-2.5">
              <div className="grid sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[11px] font-medium text-[#636366] block mb-1">Имя *</label>
                  <Input value={guest.firstName} onChange={e => setGuest({ ...guest, firstName: e.target.value })} placeholder="Пётр" />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-[#636366] block mb-1">Фамилия</label>
                  <Input value={guest.lastName} onChange={e => setGuest({ ...guest, lastName: e.target.value })} placeholder="Смирнов" />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-[#636366] block mb-1">Телефон</label>
                  <Input value={guest.phone} onChange={e => setGuest({ ...guest, phone: e.target.value })} placeholder="+7 900 123-45-67" />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-[#636366] block mb-1">Кто пригласил, примечание</label>
                  <Input value={guest.note} onChange={e => setGuest({ ...guest, note: e.target.value })} placeholder="Гость Ивана Петрова" />
                </div>
              </div>
              <p className="text-[11px] text-[#86868b] leading-relaxed">
                {walkIn ? "Гость" : "Гость занимает место наравне с резидентами, но"} карточку резидента не получает:
                клубные рассылки и подбор пар в Квантум Кофе его не касаются. Сообщение в боте ему
                не уйдёт — его там нет. Если человек уже резидент, панель это заметит по телефону
                и предложит записать его из списка.
              </p>
              <div className="flex justify-end gap-2 pt-1">
                <Button variant="outline" size="sm" onClick={onClose}>Отмена</Button>
                <Button
                  size="sm"
                  onClick={addGuest}
                  disabled={saving || !guest.firstName.trim()}
                >
                  {saving ? "Записываю…" : walkIn ? "Отметить «был»" : overLimit ? "Записать сверх лимита" : "Записать гостя"}
                </Button>
              </div>
            </div>
          ) : (
          <>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#86868b]" />
            <Input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Поиск по имени, телефону, направлению…"
              className="pl-8"
            />
          </div>

          <div className="max-h-[46vh] overflow-y-auto rounded-[12px] border border-black/[0.07] divide-y divide-black/[0.04]">
            {loading ? (
              <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-[#86868b]" /></div>
            ) : list.length === 0 ? (
              <p className="text-[12px] text-[#86868b] text-center py-10">Никого не нашлось</p>
            ) : (
              list.map(u => {
                const already = statusByUser.get(u.id);
                const checked = picked.has(u.id);
                return (
                  <button
                    key={u.id}
                    onClick={() => toggle(u.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-left transition-colors ${
                      checked ? "bg-black/[0.04]" : "hover:bg-black/[0.02]"
                    }`}
                  >
                    <span className={`w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 ${
                      checked ? "bg-[#111] border-[#111]" : "border-black/20"
                    }`}>
                      {checked && <Check className="h-3 w-3 text-white" />}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[13px] text-[#111] truncate">
                        {u.firstName} {u.lastName ?? ""}
                      </span>
                      <span className="block text-[11px] text-[#6e6e73] truncate">
                        {[u.phone, u.username ? `@${u.username}` : null, u.bizField].filter(Boolean).join(" · ") || "контактов нет"}
                      </span>
                    </span>
                    {/* Резидент без Telegram ID уведомление не получит — пусть это
                        будет видно до отправки, а не в списке ошибок после */}
                    {!u.telegramId && <Badge variant="secondary">не в боте</Badge>}
                    {already === "paid" && (walkIn
                      ? <Badge variant="success">{regByUser.get(u.id)?.walkIn ? "уже без записи" : "записывался"}</Badge>
                      : <Badge variant="success">уже участвует</Badge>)}
                    {already === "pending" && <Badge variant="warning">ждёт оплаты</Badge>}
                    {already === "rejected" && <Badge variant="destructive">отклонён</Badge>}
                  </button>
                );
              })
            )}
          </div>

          {!walkIn && <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={notify}
              onChange={e => setNotify(e.target.checked)}
              className="w-4 h-4 rounded accent-[#111]"
            />
            <span className="text-[12px] text-[#3f3f44]">
              Сообщить резидентам в боте
              <span className="text-[#86868b]"> — снимите, если записываете задним числом</span>
            </span>
          </label>}

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" size="sm" onClick={onClose}>Отмена</Button>
            <Button size="sm" onClick={submit} disabled={saving || picked.size === 0}>
              {saving ? "Записываю…" : `${walkIn ? "Отметить «был»" : overLimit ? "Записать сверх лимита" : "Записать"}${picked.size > 0 ? ` · ${picked.size}` : ""}`}
            </Button>
          </div>
          </>
          )}
        </div>
      )}
    </Modal>
  );
}
