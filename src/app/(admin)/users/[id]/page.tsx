"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft, Edit2, CalendarPlus, MessageSquare, Coffee, Wallet,
  Calendar, UserPlus, Hash, CreditCard, Loader2, Pencil, Trash2, Check, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Modal } from "@/components/ui/modal";
import { InviteLink } from "@/components/ui/invite-link";
import { MembershipBadge } from "@/components/ui/membership-badge";
import { ResidentBadge, ModeratorBadge } from "@/components/ui/resident-badge";
import { residentState, tracksMembership, STATE_INFO } from "@/lib/resident-state";
import { UserJourney } from "@/components/admin/pipeline/user-journey";
import { useCards } from "@/components/admin/pipeline/card-provider";
import { useIsSuperAdmin } from "@/components/admin/role-context";
import { UserForm, userFormValues, reasonOf, type UserFormSection } from "@/components/admin/user-form";
import { CompanyCheckPanel } from "@/components/admin/company-check";
import { DocumentsArchive } from "@/components/admin/documents";
import { parseCompanyCheck } from "@/lib/company-check";
import { formatDate, formatDateShort } from "@/lib/utils";
import { safeInternalPath, sectionOf } from "@/lib/nav-sections";
import {
  membershipState, membershipLabel, formatUntil, toUntilInput, extendedUntil, months as monthsWord,
} from "@/lib/membership";

/**
 * Карточка резидента — всё, что клуб знает о человеке, на одной странице.
 *
 * Данные о человеке физически лежат в шести таблицах, и до этой страницы
 * менеджер собирал их руками, обходя разделы панели. Здесь они сведены в один
 * экран: контакты и членство сверху, лента событий справа, анкета и переписка
 * ниже. Правки идут теми же ручками, что и из списка, — форма общая.
 */

/**
 * День без времени и по Москве — для дат вступления и выхода. Там хранится
 * полдень по МСК, и formatDate показывал бы бессмысленное «09:00»
 */
const formatDay = (d: string) =>
  new Date(d).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Moscow" });

interface Tariff { id: string; title: string; price: number; period: string; months: number; isActive: boolean }

interface Card {
  id: string; telegramId: string | null; username: string | null; inviteCode: string | null;
  firstName: string; lastName: string | null; phone: string | null;
  status: string; source: string; notes: string | null; createdAt: string;
  isStaff: boolean; isModerator: boolean;
  bizField: string | null; bizDescription: string | null; about: string | null;
  mmGroup: string | null; internalNote: string | null;
  paidUntil: string | null; tariffId: string | null; tariff: Tariff | null;
  networkingProfile: { wantsMatch: boolean; description: string | null; interest: string | null } | null;
  registrations: Array<{ id: string; status: string; createdAt: string; event: { id: string; title: string; date: string; price: number } }>;
  payments: Array<{ id: string; amount: number; status: string; createdAt: string }>;
  membershipLogs: Array<{ id: string; from: string | null; until: string | null; months: number; amount: number; source: string; adminName: string; note: string; createdAt: string; tariff: { title: string } | null }>;
  leads: Array<{ id: string; status: string; createdAt: string; notes: string; tariff: { title: string } | null }>;
  coffee: Array<{ id: string; status: string; rating: number | null; ratingNote: string; reason: string; createdAt: string; introducedAt: string | null; partner: { id: string; firstName: string; lastName: string | null } }>;
  groups: Array<{ chatId: string; title: string; status: string }>;
  stage: string; onboardingUntil: string | null;
  assignee: { id: string; name: string } | null;
  memberships: Array<{ id: string; from: string; to: string | null; group: { id: string; name: string; kind?: string } }>;
  tasks: Array<{ id: string; title: string; dueAt: string | null; doneAt: string | null; forWhom: string; kind: string; sentAt: string | null }>;
  joinedAt: string | null;
  leftAt: string | null; leftReason: string | null; leftNote: string;
  legalType: string | null; legalName: string | null; inn: string | null; requisites: string;
  companyCheck: string | null; companyCheckedAt: string | null;
  contractFile: string | null; contractSentAt: string | null; invoiceFile: string | null; invoiceSentAt: string | null;
  dialog: { id: string; status: string; messages: Array<{ id: string; text: string; fromBot: boolean; fromAdmin: boolean; createdAt: string }> } | null;
}

// Все стадии воронки: раньше половины не было, и в истории вместо слов
// появлялось «verification» или «contract»
const LEAD_STAGES: Record<string, string> = {
  new: "новая заявка", contacted: "с ним связались", approved: "одобрена",
  meeting: "встреча с основателями", verification: "верификация", contract: "договор и счёт",
  awaiting_payment: "ждёт оплаты", awaiting_proof: "ждёт чек", proof_sent: "прислал чек",
  paid: "оплачено", rejected: "отказ",
};
const LEGAL: Record<string, string> = { ip: "ИП", ooo: "ООО", self_employed: "Самозанятый", none: "Физлицо" };

/** Событие ленты: всё разнородное сводим к одному виду, чтобы отсортировать по времени */
interface Entry { at: string; icon: React.ElementType; tone: string; title: string; detail?: string; badge?: { text: string; variant: "success" | "warning" | "destructive" | "secondary" } }

function buildTimeline(c: Card): Entry[] {
  const entries: Entry[] = [];

  entries.push({
    at: c.createdAt, icon: UserPlus, tone: "text-[#8a8a8e]",
    title: "Карточка заведена",
    detail: { manual: "вручную менеджером", excel: "импорт из Excel", sales: "из бота продаж", bot_group: "из группы клуба", bot_start: "написал боту" }[c.source] ?? c.source,
  });

  for (const lead of c.leads) {
    entries.push({
      at: lead.createdAt, icon: Wallet, tone: "text-violet-500",
      title: "Заявка в боте продаж",
      detail: [lead.tariff?.title, LEAD_STAGES[lead.status] ?? lead.status].filter(Boolean).join(" · "),
    });
  }

  for (const log of c.membershipLogs) {
    entries.push({
      at: log.createdAt, icon: CreditCard, tone: "text-emerald-600",
      title: log.months > 0 ? `Членство продлено на ${monthsWord(log.months)}` : log.until ? "Срок членства изменён" : "Членство снято",
      detail: [
        log.until ? `до ${formatUntil(log.until)}` : null,
        log.tariff?.title,
        log.amount > 0 ? `${log.amount.toLocaleString("ru-RU")} ₽` : null,
        log.source === "sales" ? "подтверждение оплаты" : log.adminName || null,
        log.note || null,
      ].filter(Boolean).join(" · "),
    });
  }

  for (const reg of c.registrations) {
    entries.push({
      at: reg.createdAt, icon: Calendar, tone: "text-blue-500",
      title: `Запись: ${reg.event.title}`,
      detail: `мероприятие ${formatDateShort(reg.event.date)}`,
      badge: reg.status === "paid"
        ? { text: "Оплачено", variant: "success" }
        : reg.status === "rejected" ? { text: "Отклонено", variant: "destructive" } : { text: "Ожидает", variant: "warning" },
    });
  }

  for (const p of c.payments) {
    entries.push({
      at: p.createdAt, icon: Wallet, tone: "text-emerald-600",
      title: `Платёж ${p.amount.toLocaleString("ru-RU")} ₽`,
      badge: p.status === "success"
        ? { text: "Успешно", variant: "success" }
        : p.status === "failed" ? { text: "Ошибка", variant: "destructive" } : { text: "Ожидает", variant: "warning" },
    });
  }

  for (const m of c.coffee) {
    const name = `${m.partner.firstName} ${m.partner.lastName ?? ""}`.trim();
    entries.push({
      at: m.introducedAt ?? m.createdAt, icon: Coffee, tone: "text-amber-600",
      title: m.status === "introduced" ? `Знакомство: ${name}` : `Пара предложена: ${name}`,
      detail: m.rating ? `оценка ${m.rating}/5${m.ratingNote ? ` · ${m.ratingNote}` : ""}` : undefined,
      badge: m.status === "declined" ? { text: "Отклонена", variant: "secondary" } : undefined,
    });
  }

  return entries.sort((a, b) => +new Date(b.at) - +new Date(a.at));
}

/** Подпись над значением — в анкете вместо «Бизнес: …» в одну строку с текстом */
function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-[10.5px] uppercase tracking-wide text-[#aeaeb2] font-medium mb-0.5">{label}</p>
      {children}
    </div>
  );
}

/**
 * Длинный текст — первые строки и «Показать полностью». Описание бизнеса и
 * заметки из импорта бывают на полстраницы, и карточка превращалась в простыню
 */
function Clamp({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 260 || text.split("\n").length > 4;
  return (
    <div>
      <p className={`whitespace-pre-wrap break-words text-[12.5px] text-[#555] leading-relaxed ${long && !open ? "line-clamp-4" : ""}`}>{text}</p>
      {long && (
        <button onClick={() => setOpen(v => !v)} className="mt-0.5 text-[11.5px] text-[#888] hover:text-[#111]">
          {open ? "Свернуть" : "Показать полностью"}
        </button>
      )}
    </div>
  );
}

function Section({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <div className="surface p-4 space-y-2.5">
      <p className="text-[11px] uppercase tracking-wide text-[#bbb] font-medium">
        {title}{count !== undefined && count > 0 ? ` · ${count}` : ""}
      </p>
      {children}
    </div>
  );
}

export default function UserCardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const query = useSearchParams();

  /*
   * Куда вести «назад». Раньше было зашито /users — и из раздела «Группы»
   * человек возвращался не в группы, а в список резидентов, теряя место.
   * Адрес возврата приходит в ?from=, но принимаем только внутренние пути:
   * внешняя ссылка здесь была бы открытым редиректом.
   */
  // Подпись и адрес — из общей карты разделов: из кофе ведём в кофе, из
  // воронки — в воронку, и туда же с открытой панелью этого человека
  const backHref = safeInternalPath(query.get("from")) ?? "/users";
  const backLabel = sectionOf(backHref)?.label ?? "Резиденты";

  const [card, setCard] = useState<Card | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  /** Открытая форма и раздел, ради которого её открыли. null — закрыта, "" — только контакты */
  const [editing, setEditing] = useState<UserFormSection | "" | null>(null);
  const [extendOpen, setExtendOpen] = useState(false);
  /** Открытая вкладка. Из ссылки ?tab= — чтобы «назад» из документа возвращал туда же */
  const [tab, setTab] = useState<"overview" | "docs" | "history">(() => {
    const t = query.get("tab");
    return t === "docs" || t === "history" ? t : "overview";
  });
  const [tariffs, setTariffs] = useState<Tariff[]>([]);
  const [botUsername, setBotUsername] = useState("");
  const [notes, setNotes] = useState("");
  const [notesSaving, setNotesSaving] = useState(false);
  const [notesEditing, setNotesEditing] = useState(false);

  const load = useCallback(() => fetch(`/api/users/${id}/card`).then(async res => {
    if (res.status === 404) { setNotFound(true); setLoading(false); return; }
    if (!res.ok) { alert(await reasonOf(res)); setLoading(false); return; }
    const data: Card = await res.json();
    setCard(data);
    setLoading(false);
  }), [id]);

  const { version, reload } = useCards();
  const superAdmin = useIsSuperAdmin();
  useEffect(() => { load(); }, [load, version]);

  useEffect(() => {
    // Тарифы нужны форме продления, @username бота — ссылке-приглашению
    fetch("/api/tariffs").then(r => r.ok ? r.json() : []).then(setTariffs).catch(() => {});
    fetch("/api/join-requests").then(r => r.ok ? r.json() : null)
      .then(d => d && setBotUsername(d.botUsername ?? "")).catch(() => {});
  }, []);

  const patch = async (body: Record<string, unknown>) => {
    const res = await fetch(`/api/users/${id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    if (!res.ok) { alert(`Не удалось сохранить\n\n${await reasonOf(res)}`); return false; }
    return true;
  };

  const saveNotes = async () => {
    setNotesSaving(true);
    const ok = await patch({ notes });
    setNotesSaving(false);
    if (ok) { setNotesEditing(false); load(); }
  };

  if (loading) {
    return <div className="flex justify-center py-20"><Loader2 className="h-6 w-6 animate-spin text-[#bbb]" /></div>;
  }

  if (notFound || !card) {
    return (
      <div className="surface p-8 text-center space-y-3">
        <p className="text-[14px] text-[#111]">Карточка не найдена</p>
        <p className="text-[12px] text-[#888]">Резидента могли удалить, или ссылка устарела.</p>
        <Link href={backHref}><Button size="sm" variant="outline">Назад</Button></Link>
      </div>
    );
  }

  const name = `${card.firstName} ${card.lastName ?? ""}`.trim();
  const state = membershipState(card.paidUntil);
  const who = residentState(card);
  const timeline = buildTimeline(card);
  const hasProfile = !!(card.bizField || card.bizDescription || card.about || card.mmGroup);

  return (
    <div className="space-y-4">
      <Link href={backHref} className="inline-flex items-center gap-1.5 text-[12px] text-[#888] hover:text-[#111] transition-colors">
        <ArrowLeft className="h-3.5 w-3.5" />{backLabel}
      </Link>

      {/* ── Шапка: кто это и что с ним делать ── */}
      <div className="surface p-4 sm:p-5">
        <div className="flex items-start gap-3.5">
          <div className="w-12 h-12 rounded-full bg-black/6 flex items-center justify-center text-[16px] font-semibold shrink-0">
            {card.firstName[0]}{card.lastName?.[0] ?? ""}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="font-heading font-semibold text-[18px] text-[#111] tracking-[-0.02em]">{name}</h1>
              {/* Одно состояние — те же слова, что в списке. Раньше здесь было
                  «Активен» / «Заблокирован», а в списке и на доске — другое */}
              <ResidentBadge user={card} />
              {card.isModerator && <ModeratorBadge />}
              {/* Срок членства — только у тех, кто в клубе */}
              {tracksMembership(card) && <MembershipBadge paidUntil={card.paidUntil} />}
            </div>
            <p className="text-[12px] text-[#888] mt-1">
              {[
                card.username ? `@${card.username}` : null,
                card.phone,
                card.telegramId ? `TG: ${card.telegramId}` : null,
              ].filter(Boolean).join(" · ") || "контакты не указаны"}
            </p>
            {/* Дата вступления — заполняется руками. Пока её нет, показываем
                дату карточки, но называем честно: у импортированных это день
                импорта, а не вступления */}
            <p className="text-[11.5px] text-[#aaa] mt-0.5">
              {card.joinedAt
                ? `В клубе с ${formatDay(card.joinedAt)}`
                : `Карточка с ${formatDate(card.createdAt)} · дата вступления не указана`}
              {card.leftAt && (
                <span className="text-[#c0392b]"> · вышел {formatDay(card.leftAt)}</span>
              )}
            </p>
            {/* Что значит состояние и что с ним делать — без похода в справку.
                У обычного «В клубе» подсказка не нужна */}
            {who !== "member" && (
              <p className="text-[11.5px] text-[#888] mt-1.5">{STATE_INFO[who].hint}.</p>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Button size="sm" variant="outline" onClick={() => setEditing("")}>
              <Edit2 className="h-3.5 w-3.5" />Изменить
            </Button>
          </div>
        </div>

        {/* Резидент ещё не в боте — ссылка подставит его настоящий ID */}
        {!card.telegramId && card.inviteCode && botUsername && (
          <div className="mt-3.5 pt-3.5 border-t border-black/[0.06]">
            <InviteLink
              url={`https://t.me/${botUsername}?start=${card.inviteCode}`}
              label="Персональная ссылка-приглашение"
              hint="Отправьте её резиденту любым способом. Как только он нажмёт — Telegram ID подставится сам."
            />
          </div>
        )}
      </div>

      {/*
        Вкладки вместо одной ленты из девяти блоков. На «Обзоре» — то, с чем
        работают каждый день: членство, путь в клубе, анкета и заметки.
        Документы с юрлицом и история нужны реже — они на своих вкладках
      */}
      <div className="flex gap-1 overflow-x-auto border-b border-black/[0.06]">
        {([
          ["overview", "Обзор", 0],
          ["docs", "Документы и юрлицо", 0],
          ["history", "История", timeline.length],
        ] as const).map(([key, label, n]) => (
          <button key={key} onClick={() => setTab(key)}
            className={`shrink-0 px-3 py-2 text-[13px] border-b-2 -mb-px transition-colors ${tab === key ? "border-[#111] text-[#111] font-medium" : "border-transparent text-[#8e8e93] hover:text-[#111]"}`}>
            {label}{n > 0 && <span className="ml-1 text-[#aeaeb2] font-normal">{n}</span>}
          </button>
        ))}
      </div>

      {tab === "overview" && <>
        {/* ── Членство ── У сотрудника его нет — блок только сбивал с толку.
            У вышедшего срок остаётся для истории, но красным не горит */}
        {!card.isStaff && (
        <div className={`surface p-4 sm:p-5 ${!tracksMembership(card) ? "" : state === "expired" ? "ring-1 ring-red-200" : state === "expiring" ? "ring-1 ring-amber-200" : ""}`}>
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <p className="text-[11px] uppercase tracking-wide text-[#bbb] font-medium">Членство</p>
              <p className={`text-[15px] font-semibold mt-1 ${
                !tracksMembership(card) ? "text-[#888]"
                  : state === "expired" ? "text-red-600" : state === "expiring" ? "text-amber-700" : state === "active" ? "text-[#111]" : "text-[#bbb]"
              }`}>
                {tracksMembership(card)
                  ? membershipLabel(card.paidUntil)
                  : card.paidUntil ? `Было оплачено до ${formatUntil(card.paidUntil)}` : "Членство не заводилось"}
              </p>
              <p className="text-[12px] text-[#888] mt-0.5">
                {!tracksMembership(card)
                  ? "Человек вышел из клуба — в напоминания о продлении он не попадает"
                  : card.paidUntil ? `Оплачено до ${formatUntil(card.paidUntil)}` : "Дата окончания не задана — резидент не попадёт в напоминания о продлении"}
                {card.tariff ? ` · тариф «${card.tariff.title}»` : ""}
              </p>
            </div>
            {/* Продлевать вышедшему бессмысленно: он не вернётся в клуб от новой
                даты. Сначала возврат через этап ниже, потом продление */}
            <div className="flex items-center gap-3">
              {/* Счета — раздел супер-админа: остальным ссылка вела бы в закрытую дверь */}
              {superAdmin && <Link href={`/finance?userId=${card.id}`} className="text-[12px] text-[#888] hover:text-[#111] underline underline-offset-4">Счета и оплаты</Link>}
              {tracksMembership(card) && (
                <Button size="sm" onClick={() => setExtendOpen(true)}>
                  <CalendarPlus className="h-3.5 w-3.5" />{card.paidUntil ? "Продлить" : "Завести членство"}
                </Button>
              )}
            </div>
          </div>

          {card.membershipLogs.length > 0 && (
            <MembershipHistory
              userId={card.id}
              logs={card.membershipLogs}
              tariffs={tariffs}
              onChanged={() => { load(); router.refresh(); }}
            />
          )}
        </div>
        )}

        {/* ── Путь в клубе: этап, группа, внедрение — то же, что на доске воронки ── */}
        {!card.isStaff && (
          <UserJourney
            userId={card.id} stage={card.stage} onboardingUntil={card.onboardingUntil}
            assignee={card.assignee} memberships={card.memberships} tasks={card.tasks}
            leftAt={card.leftAt} leftReason={card.leftReason} leftNote={card.leftNote}
            hasTelegram={!!card.telegramId}
            onChanged={async () => { await load(); await reload(); }}
          />
        )}

        <div className="grid lg:grid-cols-2 gap-4 items-start">
          {/* ── Анкета ── */}
          <Section title="Анкета">
            {hasProfile ? (
              <div className="space-y-2.5">
                {card.bizField && <Fact label="Направление"><p className="text-[13px] font-medium text-[#111]">{card.bizField}</p></Fact>}
                {card.bizDescription && <Fact label="Бизнес"><Clamp text={card.bizDescription} /></Fact>}
                {card.about && <Fact label="О резиденте"><Clamp text={card.about} /></Fact>}
                {card.mmGroup && <Fact label="Мастермайнд"><p className="text-[12.5px] text-[#555]">{card.mmGroup}</p></Fact>}
              </div>
            ) : (
              <p className="text-[12px] text-[#bbb]">
                Анкета не заполнена — подбор пары в Квантум Кофе будет неточным.
              </p>
            )}
            {/* Правка анкеты открывает ту же форму, но сразу на анкете — без
                пролистывания контактов и юрлица */}
            <Button size="sm" variant="ghost" onClick={() => setEditing("profile")}>
              <Edit2 className="h-3 w-3" />{hasProfile ? "Изменить анкету" : "Заполнить анкету"}
            </Button>

            {card.networkingProfile?.interest && (
              <div className="rounded-[10px] bg-black/[0.03] px-3 py-2">
                <p className="text-[10.5px] text-[#999] mb-0.5">Что ищет сейчас — написал сам в боте</p>
                <p className="text-[12px] text-[#555] leading-relaxed">{card.networkingProfile.interest}</p>
              </div>
            )}

            {card.internalNote && (
              <div className="rounded-[10px] border border-amber-200 bg-amber-50/60 px-3 py-2">
                <p className="text-[10.5px] font-medium text-amber-700 mb-0.5">Внутренняя пометка — резидентам не показывается</p>
                <p className="text-[12px] text-amber-900 leading-relaxed">{card.internalNote}</p>
              </div>
            )}
          </Section>

          {/* ── Заметки: просмотр по умолчанию ── */}
          <Section title="Заметки">
            {notesEditing ? <>
              <Textarea
                value={notes}
                onChange={e => setNotes(e.target.value)}
                rows={3}
                placeholder="Что важно помнить об этом человеке"
                aria-label="Заметки о резиденте"
                className="text-[12px]"
              />
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="outline" disabled={notesSaving} onClick={() => { setNotes(card.notes ?? ""); setNotesEditing(false); }}>Отменить</Button>
                <Button size="sm" onClick={saveNotes} disabled={notesSaving || notes === (card.notes ?? "")}>{notesSaving ? "Сохранение…" : "Сохранить"}</Button>
              </div>
            </> : <>
              {card.notes ? <Clamp text={card.notes} /> : <p className="text-[12px] text-[#bbb]">Заметок пока нет.</p>}
              <Button size="sm" variant="ghost" onClick={() => { setNotes(card.notes ?? ""); setNotesEditing(true); }}>
                <Edit2 className="h-3 w-3" />{card.notes ? "Изменить заметки" : "Добавить заметку"}
              </Button>
            </>}
          </Section>

        </div>
      </>}

      {tab === "docs" && <>
        {/* Документы — отдельным блоком: это архив, к нему возвращаются, а не
            шаг пути, который можно свернуть и забыть */}
        <Section title="Документы">
          <DocumentsArchive target={{ userId: card.id }} hasTelegram={!!card.telegramId} />
        </Section>

        <Section title="Юрлицо и проверка ИНН">
          {card.legalType || card.legalName || card.inn ? (
            <p className="text-[12.5px] text-[#333]">
              {[LEGAL[card.legalType ?? ""], card.legalName, card.inn && `ИНН ${card.inn}`].filter(Boolean).join(" · ")}
            </p>
          ) : <p className="text-[12px] text-[#bbb]">Юрлицо не указано — впишите ИНН и нажмите «Проверить»: тип и название подтянутся из реестра.</p>}
          <CompanyCheckPanel key={`${card.id}:${card.companyCheckedAt ?? "none"}`} target={{ userId: card.id }}
            inn={card.inn} legalType={card.legalType} legalName={card.legalName} innInput
            initial={parseCompanyCheck(card.companyCheck)} checkedAt={card.companyCheckedAt}
            // Проверка сохранила ИНН, а пустые тип и название — из реестра: перечитываем карточку
            onChecked={() => load()} />
          <Button size="sm" variant="ghost" onClick={() => setEditing("legal")} className="h-7 text-[11.5px]">
            <Edit2 className="h-3 w-3" />Реквизиты и юрлицо вручную
          </Button>
          {card.requisites && <details>
            <summary className="cursor-pointer text-[11.5px] text-[#888]">Реквизиты</summary>
            <pre className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-black/[0.03] px-3 py-2 text-[11px] text-[#666]">{card.requisites}</pre>
          </details>}
        </Section>

      </>}

      {tab === "history" && (
        <div className="grid lg:grid-cols-2 gap-4 items-start">
        {/* ── Лента событий ── */}
        <Section title="История" count={timeline.length}>
          {timeline.length === 0 ? (
            <p className="text-[12px] text-[#bbb]">Пока ничего не происходило.</p>
          ) : (
            <div className="space-y-3">
              {timeline.map((e, i) => {
                const Icon = e.icon;
                return (
                  <div key={i} className="flex gap-2.5">
                    <div className="flex flex-col items-center shrink-0">
                      <Icon className={`h-3.5 w-3.5 mt-0.5 ${e.tone}`} />
                      {i < timeline.length - 1 && <div className="w-px flex-1 bg-black/[0.07] mt-1" />}
                    </div>
                    <div className="flex-1 min-w-0 pb-0.5">
                      <div className="flex items-baseline gap-2 flex-wrap">
                        <p className="text-[12.5px] text-[#111]">{e.title}</p>
                        {e.badge && <Badge variant={e.badge.variant}>{e.badge.text}</Badge>}
                      </div>
                      <p className="text-[11px] text-[#aaa]">
                        {formatDate(e.at)}{e.detail ? ` · ${e.detail}` : ""}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Section>

          <div className="space-y-4">
            {card.groups.length > 0 && (
              <Section title="Чаты Telegram" count={card.groups.length}>
                <div className="flex flex-wrap gap-1.5">
                  {card.groups.map(g => (
                    <span key={g.chatId} className="inline-flex items-center gap-1 rounded-full bg-black/[0.05] px-2 py-0.5 text-[11.5px] text-[#555]">
                      <Hash className="h-3 w-3 text-[#bbb]" />{g.title}
                    </span>
                  ))}
                </div>
              </Section>
            )}

            {/* ── Кофе-пары ── */}
            {card.coffee.length > 0 && (
              <Section title="Квантум Кофе" count={card.coffee.length}>
                {card.coffee.map(m => (
                  <div key={m.id} className="flex items-baseline justify-between gap-3">
                    <Link href={`/users/${m.partner.id}?from=${encodeURIComponent(`/users/${card.id}`)}`} className="text-[12.5px] text-[#111] hover:underline truncate">
                      {m.partner.firstName} {m.partner.lastName ?? ""}
                    </Link>
                    <span className="text-[11px] text-[#aaa] shrink-0">
                      {m.status === "introduced" ? "знакомство отправлено" : m.status === "declined" ? "отклонена" : "ждёт решения"}
                      {m.rating ? ` · ${m.rating}/5` : ""}
                    </span>
                  </div>
                ))}
              </Section>
            )}

            {/* ── Переписка ── */}
            <Section title="Переписка">
              {!card.dialog || card.dialog.messages.length === 0 ? (
                <p className="text-[12px] text-[#bbb]">Резидент ещё не писал боту.</p>
              ) : (
                <>
                  <div className="space-y-2">
                    {[...card.dialog.messages].reverse().slice(-6).map(m => (
                      <div key={m.id} className={m.fromBot || m.fromAdmin ? "pl-6" : "pr-6"}>
                        <div className={`rounded-[10px] px-2.5 py-1.5 text-[12px] leading-relaxed ${
                          m.fromAdmin ? "bg-[#111] text-white" : m.fromBot ? "bg-black/[0.05] text-[#555]" : "bg-blue-50 text-[#111]"
                        }`}>
                          <div dangerouslySetInnerHTML={{ __html: m.text }} />
                        </div>
                        <p className="text-[10.5px] text-[#bbb] mt-0.5">
                          {m.fromAdmin ? "менеджер" : m.fromBot ? "бот" : card.firstName} · {formatDate(m.createdAt)}
                        </p>
                      </div>
                    ))}
                  </div>
                  <Link href="/dialogs" className="inline-flex items-center gap-1.5 text-[12px] text-[#111] hover:underline">
                    <MessageSquare className="h-3.5 w-3.5" />Открыть диалог
                  </Link>
                </>
              )}
            </Section>
          </div>
        </div>
      )}

      <Modal open={editing !== null} onClose={() => setEditing(null)} title="Редактировать резидента" width="lg">
        {editing !== null && <UserForm
          userId={card.id}
          section={editing || undefined}
          initial={userFormValues(card as unknown as Record<string, string | boolean | null>)}
          onCancel={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); }}
        />}
      </Modal>

      <ExtendMembership
        open={extendOpen}
        onClose={() => setExtendOpen(false)}
        card={card}
        tariffs={tariffs}
        onDone={() => { setExtendOpen(false); load(); router.refresh(); }}
      />
    </div>
  );
}

type MembershipLog = Card["membershipLogs"][number];

/**
 * История членства с правкой.
 *
 * Журнал нужен не только «посмотреть»: суммы заносят на бегу, тариф выбирают не
 * тот, продлевают не на тот срок. Поэтому каждую запись можно поправить или
 * удалить. Срок резидента при этом не трогаем — он живёт в карточке; исключение
 * делает сервер для последней операции, которая этот срок и задала.
 */
function MembershipHistory({ userId, logs, tariffs, onChanged }: {
  userId: string; logs: MembershipLog[]; tariffs: Tariff[]; onChanged: () => void;
}) {
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState<MembershipLog | null>(null);
  const [busyId, setBusyId] = useState("");

  const visible = all ? logs : logs.slice(0, 5);

  const remove = async (log: MembershipLog) => {
    const last = logs[0]?.id === log.id;
    if (!confirm(last
      ? "Удалить последнюю операцию? Срок членства вернётся к значению до неё."
      : "Удалить запись из истории? Срок членства не изменится.")) return;
    setBusyId(log.id);
    const res = await fetch(`/api/users/${userId}/membership/${log.id}`, { method: "DELETE" });
    setBusyId("");
    if (!res.ok) { alert(`Не удалось удалить\n\n${await reasonOf(res)}`); return; }
    onChanged();
  };

  return (
    <div className="mt-3.5 pt-3.5 border-t border-black/[0.06]">
      <div className="flex items-center justify-between mb-1.5">
        <p className="text-[10.5px] uppercase tracking-wide text-[#aeaeb2] font-medium">История · {logs.length}</p>
        {logs.length > 5 && (
          <button onClick={() => setAll(v => !v)} className="text-[11px] text-[#888] hover:text-[#111] hover:underline">
            {all ? "свернуть" : `показать все (${logs.length})`}
          </button>
        )}
      </div>

      <div className="divide-y divide-black/[0.04]">
        {visible.map((log, i) => (
          <div key={log.id} className="group flex items-baseline gap-2 py-1.5 text-[12px]">
            <span className="text-[#555] flex-1 min-w-0 truncate">
              {log.months > 0 ? `+${monthsWord(log.months)}` : "дата изменена"}
              {log.until ? ` → ${formatUntil(log.until)}` : " → членство снято"}
              {log.amount > 0 ? ` · ${log.amount.toLocaleString("ru-RU")} ₽` : ""}
              {log.tariff ? ` · «${log.tariff.title}»` : ""}
              {log.note ? ` · ${log.note}` : ""}
            </span>
            <span className="text-[#bbb] shrink-0">
              {formatDateShort(log.createdAt)}{log.source === "sales" ? " · продажи" : log.adminName ? ` · ${log.adminName}` : ""}
            </span>
            <span className="flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
              <button onClick={() => setEditing(log)} title="Изменить запись"
                className="w-6 h-6 rounded-lg flex items-center justify-center text-[#aeaeb2] hover:text-[#111] hover:bg-black/[0.05]"><Pencil className="h-3 w-3" /></button>
              <button onClick={() => remove(log)} disabled={busyId === log.id} title={i === 0 && !all ? "Удалить (срок вернётся к прежнему)" : "Удалить запись"}
                className="w-6 h-6 rounded-lg flex items-center justify-center text-[#aeaeb2] hover:text-red-600 hover:bg-red-50 disabled:opacity-40"><Trash2 className="h-3 w-3" /></button>
            </span>
          </div>
        ))}
      </div>

      {editing && (
        <EditMembershipLog
          userId={userId}
          log={editing}
          tariffs={tariffs}
          isLatest={logs[0]?.id === editing.id}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); onChanged(); }}
        />
      )}
    </div>
  );
}

/** Правка одной записи журнала: что менеджер мог ввести неверно */
function EditMembershipLog({ userId, log, tariffs, isLatest, onClose, onSaved }: {
  userId: string; log: MembershipLog; tariffs: Tariff[]; isLatest: boolean;
  onClose: () => void; onSaved: () => void;
}) {
  const [amount, setAmount] = useState(String(log.amount || ""));
  const [tariffId, setTariffId] = useState(tariffs.find(t => t.title === log.tariff?.title)?.id ?? "");
  const [note, setNote] = useState(log.note);
  const [until, setUntil] = useState(toUntilInput(log.until));
  const [when, setWhen] = useState(log.createdAt.slice(0, 10));
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setSaving(true);
    const res = await fetch(`/api/users/${userId}/membership/${log.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        amount: Number(amount) || 0, tariffId, note, createdAt: when,
        // Срок правим только у последней операции — остальные записи это история
        ...(isLatest ? { until } : {}),
      }),
    });
    setSaving(false);
    if (!res.ok) { alert(`Не удалось сохранить\n\n${await reasonOf(res)}`); return; }
    onSaved();
  };

  return (
    <Modal open onClose={onClose} title="Запись в истории членства">
      <div className="space-y-3.5">
        <p className="text-[12px] text-[#888] rounded-[10px] bg-black/[0.03] px-3 py-2">
          {log.months > 0 ? `Продление на ${monthsWord(log.months)}` : "Дата задана вручную"}
          {log.until ? ` · до ${formatUntil(log.until)}` : " · членство снято"}
          {log.source === "sales" ? " · операция из продаж" : ""}
        </p>

        {isLatest ? (
          <div>
            <label className="text-[11px] font-medium text-[#888] block mb-1">Оплачено до</label>
            <Input type="date" value={until} onChange={e => setUntil(e.target.value)} />
            <p className="text-[11px] text-[#aaa] mt-1">Это последняя операция — вместе с ней изменится и срок в карточке.</p>
          </div>
        ) : (
          <p className="text-[11px] text-[#aaa]">
            Срок правится только у последней операции: записи постарше — история, менять её задним числом нельзя.
          </p>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-[11px] font-medium text-[#888] block mb-1">Сумма, ₽</label>
            <Input type="number" min={0} value={amount} onChange={e => setAmount(e.target.value)} placeholder="0" />
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#888] block mb-1">Дата операции</label>
            <Input type="date" value={when} onChange={e => setWhen(e.target.value)} />
          </div>
        </div>

        <div>
          <label className="text-[11px] font-medium text-[#888] block mb-1">Тариф</label>
          <select value={tariffId} onChange={e => setTariffId(e.target.value)}
            className="h-9 w-full rounded-xl border border-black/10 bg-white/80 px-3 text-[13px] text-[#111] focus:outline-none focus:ring-2 focus:ring-black/12">
            <option value="">Не указан</option>
            {tariffs.map(t => (
              <option key={t.id} value={t.id}>
                {t.title}{t.months > 0 ? ` · ${monthsWord(t.months)}` : ""}{t.price > 0 ? ` · ${t.price.toLocaleString("ru-RU")} ₽` : ""}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="text-[11px] font-medium text-[#888] block mb-1">Примечание</label>
          <Input value={note} onChange={e => setNote(e.target.value)} placeholder="Например: оплатил наличными на встрече" />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" size="sm" onClick={onClose}><X className="h-3.5 w-3.5" />Отмена</Button>
          <Button size="sm" onClick={submit} disabled={saving}><Check className="h-3.5 w-3.5" />{saving ? "Сохранение…" : "Сохранить"}</Button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * Продление членства.
 *
 * Срок считается от конца текущего периода, если он ещё идёт: оплаченные дни
 * при досрочном продлении сгорать не должны. Дату показываем до нажатия —
 * менеджер видит результат заранее и не проверяет его потом в карточке.
 */
function ExtendMembership({
  open, onClose, card, tariffs, onDone,
}: {
  open: boolean; onClose: () => void; card: Card; tariffs: Tariff[]; onDone: () => void;
}) {
  const [mode, setMode] = useState<"extend" | "exact">("extend");
  const [count, setCount] = useState(12);
  const [tariffId, setTariffId] = useState(card.tariffId ?? "");
  // Сумма подставляется из уже выбранного тарифа: чаще всего продлевают тем же,
  // чем платили в прошлый раз, и перебивать цену руками не нужно
  const [amount, setAmount] = useState(card.tariff?.price ? String(card.tariff.price) : "");
  const [note, setNote] = useState("");
  const [until, setUntil] = useState(toUntilInput(card.paidUntil));
  const [saving, setSaving] = useState(false);

  const pickTariff = (id: string) => {
    setTariffId(id);
    const t = tariffs.find(x => x.id === id);
    if (!t) return;
    // Тариф знает и срок, и цену — переспрашивать их у менеджера незачем
    if (t.months > 0) setCount(t.months);
    if (t.price > 0) setAmount(String(t.price));
  };

  const submit = async () => {
    setSaving(true);
    const res = await fetch(`/api/users/${card.id}/membership`, {
      method: mode === "extend" ? "POST" : "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        mode === "extend"
          ? { months: count, tariffId: tariffId || undefined, amount: Number(amount) || 0, note }
          : { paidUntil: until, tariffId, note }
      ),
    });
    setSaving(false);
    if (!res.ok) { alert(`Не удалось сохранить\n\n${await reasonOf(res)}`); return; }
    onDone();
  };

  const preview = extendedUntil(card.paidUntil, count);

  return (
    <Modal open={open} onClose={onClose} title="Членство в клубе">
      <div className="space-y-3.5">
        <div className="flex gap-1.5">
          {([["extend", "Продлить"], ["exact", "Задать дату"]] as const).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setMode(key)}
              className={`px-2.5 py-1.5 rounded-lg text-[12px] font-medium transition-colors ${
                mode === key ? "bg-[#111] text-white" : "bg-black/[0.04] text-[#666] hover:bg-black/[0.07]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {mode === "extend" ? (
          <>
            <div className="flex flex-wrap gap-1.5">
              {[1, 3, 6, 12].map(n => (
                <button
                  key={n}
                  onClick={() => setCount(n)}
                  className={`px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors ${
                    count === n ? "bg-black/[0.10] text-[#111]" : "bg-black/[0.04] text-[#666] hover:bg-black/[0.07]"
                  }`}
                >
                  {monthsWord(n)}
                </button>
              ))}
              <Input
                type="number" min={1} max={60} value={count}
                onChange={e => setCount(Math.max(1, Math.min(60, Number(e.target.value) || 1)))}
                className="w-20 h-[30px] text-[12px]"
              />
            </div>
            <p className="text-[12px] text-[#555] rounded-[10px] bg-black/[0.03] px-3 py-2">
              {card.paidUntil
                ? <>Сейчас оплачено до <b>{formatUntil(card.paidUntil)}</b> → станет <b>{formatUntil(preview)}</b></>
                : <>Членство начнётся сегодня и будет действовать до <b>{formatUntil(preview)}</b></>}
            </p>
          </>
        ) : (
          <div>
            <label className="text-[11px] font-medium text-[#888] block mb-1">Оплачено до</label>
            <Input type="date" value={until} onChange={e => setUntil(e.target.value)} />
            <p className="text-[11px] text-[#aaa] mt-1">
              Пустое поле снимает членство: резидент перестанет попадать в напоминания о продлении.
              Статус доступа к боту при этом не меняется.
            </p>
          </div>
        )}

        <div>
          <label className="text-[11px] font-medium text-[#888] block mb-1">Тариф</label>
          <select
            value={tariffId}
            onChange={e => pickTariff(e.target.value)}
            className="h-9 w-full rounded-xl border border-black/10 bg-white/80 px-3 text-[13px] text-[#111] focus:outline-none focus:ring-2 focus:ring-black/12"
          >
            <option value="">Не указан</option>
            {tariffs.map(t => (
              <option key={t.id} value={t.id}>
                {t.title}{t.months > 0 ? ` · ${monthsWord(t.months)}` : ""}{t.price > 0 ? ` · ${t.price.toLocaleString("ru-RU")} ₽` : ""}
              </option>
            ))}
          </select>
        </div>

        {mode === "extend" && (
          <div>
            <label className="text-[11px] font-medium text-[#888] block mb-1">Сумма, ₽</label>
            <Input type="number" min={0} value={amount} onChange={e => setAmount(e.target.value)} placeholder="0" />
          </div>
        )}

        <div>
          <label className="text-[11px] font-medium text-[#888] block mb-1">Примечание</label>
          <Input value={note} onChange={e => setNote(e.target.value)} placeholder="Например: оплатил наличными на встрече" />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" size="sm" onClick={onClose}>Отмена</Button>
          <Button size="sm" onClick={submit} disabled={saving}>{saving ? "Сохранение…" : "Сохранить"}</Button>
        </div>
      </div>
    </Modal>
  );
}
