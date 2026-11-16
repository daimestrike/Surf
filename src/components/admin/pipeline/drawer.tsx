"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { X, ExternalLink, Check, Plus, MessageSquare, Phone, AtSign, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DateTimePicker } from "@/components/ui/datetime-picker";
import { ProofView } from "@/components/ui/proof-view";
import { CompanyCheckPanel } from "@/components/admin/company-check";
import { BusinessSources } from "@/components/admin/business-sources";
import { CrmExport } from "@/components/admin/crm-export";
import { ResidentGroups } from "@/components/admin/resident-groups";
import { DocRow, DocumentsArchive } from "@/components/admin/documents";
import { UserForm, userFormValues } from "@/components/admin/user-form";
import { useIsSuperAdmin } from "@/components/admin/role-context";
import { Modal } from "@/components/ui/modal";
import { parseCompanyCheck } from "@/lib/company-check";
import { fullCardHref } from "@/lib/nav-sections";
import { cn } from "@/lib/utils";
import { toMskInputValue } from "@/lib/msk";
import { type Board, type BoardCard, type Column, fmtDateTime, fmtDate, reasonOf, useNow } from "./types";
import { realTelegramId } from "@/lib/app-lead";
import { notify, ask } from "@/components/ui/feedback";

const LEGAL = [
  { key: "ip", label: "ИП" }, { key: "ooo", label: "ООО" }, { key: "self_employed", label: "Самозанятый" }, { key: "none", label: "Физлицо" },
];

interface Task { id: string; title: string; dueAt: string | null; doneAt: string | null; forWhom: string; kind: string; sentAt: string | null; assignee: { id: string; name: string } | null }
interface Log { id: string; from: string; to: string; adminName: string; note: string; createdAt: string }

interface LeadDetail {
  id: string; firstName: string; lastName: string | null; username: string | null; phone: string | null; telegramId: string;
  status: string; notes: string; role: string | null; city: string | null; request: string | null; source: string | null;
  chatTitle?: string | null; chatMessage?: string | null; chatLink?: string | null; catchReason?: string | null;
  tariffId: string | null; tariff: { id: string; title: string; price: number; months: number } | null;
  assignee: { id: string; name: string } | null; targetGroup: { id: string; name: string } | null;
  meetingAt: string | null; meetingNote: string;
  legalType: string | null; legalName: string | null; inn: string | null; requisites: string; verified: string; verifiedNote: string;
  companyCheck: string | null; companyCheckedAt: string | null;
  contractFile: string | null; contractSentAt: string | null; invoiceFile: string | null; invoiceSentAt: string | null;
  proofFile: string | null; proofFileId: string | null; proofType: string | null; rejectReason: string | null;
  stageLogs: Log[]; tasks: Task[]; createdAt: string;
}

interface UserDetail {
  id: string; firstName: string; lastName: string | null; username: string | null; phone: string | null; telegramId: string | null;
  stage: string; status: string; paidUntil: string | null; onboardingUntil: string | null; notes: string | null;
  bizField: string | null; bizDescription: string | null; about: string | null;
  tariff: { id: string; title: string } | null; assignee: { id: string; name: string } | null;
  currentGroups: Array<{ id: string; name: string; kind: string }>;
  memberships: Array<{ id: string; from: string; to: string | null; note: string; group: { id: string; name: string } }>;
  legalType: string | null; legalName: string | null; inn: string | null; requisites: string;
  companyCheck: string | null; companyCheckedAt: string | null;
  contractFile: string | null; contractSentAt: string | null; invoiceFile: string | null; invoiceSentAt: string | null;
  leftAt: string | null; leftReason: string | null; leftNote: string;
  stageLogs: Log[]; tasks: Task[];
  dialog: { id: string } | null;
}

/**
 * Боковая панель карточки. Заявка редактируется целиком здесь — у неё нет
 * своей страницы. У резидента есть полная карточка, поэтому тут — то, что
 * нужно для движения по воронке, и ссылка на всё остальное.
 */
export function Drawer({
  card, board, onClose, onChanged, onMove, onAssign, onDelete,
}: {
  card: BoardCard;
  board: Board;
  onClose: () => void;
  onChanged: () => void;
  onMove: (card: BoardCard, to: string) => void;
  onAssign: (card: BoardCard, assigneeId: string | null) => Promise<void>;
  onDelete: (card: BoardCard) => void;
}) {
  // Форма профиля открыта поверх панели — Esc закрывает сначала её, а не панель
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && !editing && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose, editing]);

  const columns = board.columns.filter(c => c.side === card.kind && c.dropTo);

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/20 backdrop-blur-[1px]" onClick={onClose} />
      <aside className="fixed right-0 top-0 bottom-0 z-50 w-full sm:w-[460px] bg-white/95 backdrop-blur-xl shadow-[-8px_0_40px_rgba(0,0,0,0.12)] flex flex-col">
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-black/[0.06] shrink-0">
          <div className="min-w-0">
            <p className="text-[11px] uppercase tracking-wide text-[#6e6e73]">{card.kind === "lead" ? "Заявка" : "Резидент"}</p>
            <h2 className="font-heading font-semibold text-[16px] text-[#111] truncate">{card.name}</h2>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {/* Резидента правим здесь же: раньше «Изменить» было только на полной
                карточке, и ради опечатки в телефоне приходилось уходить из воронки */}
            {card.kind === "user" && (
              <>
                <button onClick={() => setEditing(true)} title="Изменить профиль"
                  className="h-7 px-2.5 inline-flex items-center gap-1 rounded-full bg-black/6 hover:bg-black/10 text-[12px] text-[#333]">
                  <Pencil className="h-3 w-3" />Изменить
                </button>
                <Link href={fullCardHref(card.id)} title="Полная карточка: история, членство, мероприятия"
                  className="w-7 h-7 flex items-center justify-center rounded-full bg-black/6 hover:bg-black/10 text-[#545458]">
                  <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              </>
            )}
            <button onClick={() => onDelete(card)} title={card.kind === "lead" ? "Удалить заявку" : "Удалить или убрать с доски"}
              className="w-7 h-7 flex items-center justify-center rounded-full bg-black/6 hover:bg-red-50 text-[#6e6e73] hover:text-red-600">
              <Trash2 className="h-3.5 w-3.5" />
            </button>
            <button onClick={onClose} title="Закрыть" className="w-7 h-7 flex items-center justify-center rounded-full bg-black/6 hover:bg-black/10">
              <X className="h-3.5 w-3.5 text-[#545458]" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Стадия и ответственный — общее для обоих */}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Стадия">
              <select
                className="w-full h-8 rounded-lg border border-black/10 bg-white/80 px-2 text-[13px]"
                value={card.kind === "lead" ? card.column : card.stage}
                onChange={e => onMove(card, e.target.value)}
              >
                {columns.map((c: Column) => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select>
            </Field>
            <Field label="Ответственный">
              <select
                className="w-full h-8 rounded-lg border border-black/10 bg-white/80 px-2 text-[13px]"
                value={card.assignee?.id ?? ""}
                onChange={e => onAssign(card, e.target.value || null)}
              >
                <option value="">— не назначен</option>
                {board.admins.map(a => <option key={a.id} value={a.id}>{a.name}{a.telegramId ? "" : " (не заходил в бота)"}</option>)}
              </select>
              {board.admins.length === 0 && (
                <p className="text-[11px] text-amber-700">Сотрудников нет: в «Резидентах» отметьте карточки галочкой «Сотрудник клуба»</p>
              )}
            </Field>
          </div>

          {card.kind === "lead"
            ? <LeadBody id={card.id} card={card} board={board} onChanged={onChanged} onMove={to => onMove(card, to)} />
            : <UserBody id={card.id} card={card} board={board} onChanged={onChanged} onMove={to => onMove(card, to)}
                editing={editing} onEditDone={() => setEditing(false)} />}
        </div>
      </aside>
    </>
  );
}

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="space-y-1">
      <p className="text-[11px] text-[#6e6e73]">{label}</p>
      {children}
      {hint && <p className="text-[11px] text-[#86868b]">{hint}</p>}
    </div>
  );
}

function Block({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-[#636366]">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}

function Contacts({ phone, username, telegramId }: { phone: string | null; username: string | null; telegramId: string | null }) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-[#3f3f44]">
      {phone && <span className="flex items-center gap-1"><Phone className="h-3 w-3 text-[#86868b]" />{phone}</span>}
      {username && <a href={`https://t.me/${username}`} target="_blank" rel="noreferrer" className="flex items-center gap-1 hover:underline"><AtSign className="h-3 w-3 text-[#86868b]" />{username}</a>}
      {!phone && !username && telegramId && <span className="text-[#86868b]">только Telegram ID {telegramId}</span>}
    </div>
  );
}

// ─── Заявка ───────────────────────────────────────────────────────────────────

function LeadBody({ id, card, board, onChanged, onMove }: { id: string; card: BoardCard; board: Board; onChanged: () => void; onMove: (columnKey: string) => void }) {
  const superAdmin = useIsSuperAdmin();
  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<Partial<LeadDetail>>({});
  const [tariffs, setTariffs] = useState<Array<{ id: string; title: string; isActive: boolean }>>([]);
  useEffect(() => { fetch("/api/tariffs").then(r => r.ok ? r.json() : []).then(setTariffs).catch(() => {}); }, []);

  const load = useCallback(async () => {
    const r = await fetch(`/api/leads/${id}`);
    if (r.ok) { setLead(await r.json()); setDraft({}); }
  }, [id]);
  // Карточка на доске обновляется после каждого действия (назначили, перевели) —
  // вместе с ней перечитываем и детали, иначе задачи и история отстают
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/leads/${id}`, { signal: controller.signal })
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (data && !controller.signal.aborted) { setLead(data); setDraft({}); } })
      .catch(() => {});
    return () => controller.abort();
  }, [id, card]);

  const patch = async (body: Record<string, unknown>) => {
    setSaving(true);
    const r = await fetch(`/api/leads/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setSaving(false);
    if (!r.ok) { notify(await reasonOf(r)); return false; }
    await load(); onChanged(); return true;
  };

  const doc = async (kind: "contract" | "invoice", action: "send" | "delete") => {
    if (action === "delete" && !await ask("Удалить файл?")) return;
    setSaving(true);
    const r = await fetch(`/api/leads/${id}/documents`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, action }) });
    setSaving(false);
    if (!r.ok) { notify(await reasonOf(r)); return; }
    await load(); onChanged();
  };

  const upload = async (kind: "contract" | "invoice", file: File) => {
    const fd = new FormData(); fd.append("kind", kind); fd.append("file", file);
    setSaving(true);
    const r = await fetch(`/api/leads/${id}/documents`, { method: "POST", body: fd });
    setSaving(false);
    if (!r.ok) { notify(await reasonOf(r)); return; }
    await load(); onChanged();
  };

  if (!lead) return <p className="text-[12px] text-[#86868b]">Загрузка…</p>;
  const v = <K extends keyof LeadDetail>(k: K): LeadDetail[K] => (draft[k] !== undefined ? draft[k] : lead[k]) as LeadDetail[K];
  const dirty = Object.keys(draft).length > 0;

  const next = leadNextStep(card.column, lead);

  return (
    <>
      <NextStep
        step={next}
        busy={saving}
        onClick={async () => {
          if (!next?.to) return;
          if (next.to === "send_invoice") { await doc("invoice", "send"); return; }
          onMove(next.to);
        }}
      />

      <Block title="Контакты">
        <Contacts phone={lead.phone} username={lead.username} telegramId={lead.telegramId} />
        <div className="flex flex-wrap gap-1.5 text-[11px]">
          {lead.tariff && <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[#4a4a4f]">{lead.tariff.title} · {lead.tariff.price.toLocaleString("ru-RU")} ₽</span>}
          {lead.role && <span className="rounded-full bg-black/[0.04] px-2 py-0.5 text-[#636366]">{lead.role === "owner" ? "владелец" : "топ-менеджер"}</span>}
          {lead.source && <span className="rounded-full bg-black/[0.04] px-2 py-0.5 text-[#636366]">из: {lead.source}</span>}
        </div>
        {superAdmin && <Link href="/sales" className="inline-flex items-center gap-1 text-[12px] text-[#111] hover:underline"><ExternalLink className="h-3 w-3" />В продажах: тарифы и чек</Link>}
      </Block>

      {/* Пойман ловцом в чате: что человек написал и где — с этого менеджер начинает разговор */}
      {lead.chatTitle && (
        <Block title={`Из чата «${lead.chatTitle}»`}>
          <p className="text-[11px] text-[#6e6e73]">
            {lead.catchReason === "join_request" ? "Запрос на вступление в группу"
              : lead.catchReason === "mention" ? "Обратился к боту в чате"
              : "ИИ увидел интерес к клубу"}
          </p>
          {lead.chatMessage && (
            <blockquote className="rounded-lg bg-black/[0.03] border-l-2 border-black/15 px-3 py-2 text-[13px] text-[#333] whitespace-pre-wrap">{lead.chatMessage}</blockquote>
          )}
          {lead.chatLink && (
            <a href={lead.chatLink} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[12px] text-[#111] hover:underline">
              <ExternalLink className="h-3 w-3" />Открыть сообщение в Telegram
            </a>
          )}
        </Block>
      )}

      <Block title="План">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Тариф">
            <select className="w-full h-8 rounded-lg border border-black/10 bg-white/80 px-2 text-[13px]" value={lead.tariffId ?? ""} onChange={e => patch({ tariffId: e.target.value || null })}>
              <option value="">— не выбран</option>
              {tariffs.filter(t => t.isActive || t.id === lead.tariffId).map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
            </select>
          </Field>
          <Field label="Группа после входа">
            <select className="w-full h-8 rounded-lg border border-black/10 bg-white/80 px-2 text-[13px]" value={lead.targetGroup?.id ?? ""} onChange={e => patch({ targetGroupId: e.target.value || null })}>
              <option value="">— не выбрана</option>
              {board.groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </Field>
        </div>
      </Block>

      <Block title="Встреча с основателями">
        <DateTimePicker value={v("meetingAt") ? toMskInputValue(v("meetingAt")!) : ""} onChange={val => setDraft(d => ({ ...d, meetingAt: val || null }))} />
        <Textarea rows={2} value={v("meetingNote")} onChange={e => setDraft(d => ({ ...d, meetingNote: e.target.value }))} placeholder="Как прошла, что решили" className="text-[13px]" />
      </Block>

      <Block title="Верификация" right={<Verdict value={v("verified")} onChange={val => setDraft(d => ({ ...d, verified: val }))} />}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Тип">
            <select className="w-full h-8 rounded-lg border border-black/10 bg-white/80 px-2 text-[13px]" value={v("legalType") ?? ""} onChange={e => setDraft(d => ({ ...d, legalType: e.target.value || null }))}>
              <option value="">—</option>
              {LEGAL.map(l => <option key={l.key} value={l.key}>{l.label}</option>)}
            </select>
          </Field>
          <Field label="ИНН"><Input value={v("inn") ?? ""} onChange={e => setDraft(d => ({ ...d, inn: e.target.value }))} className="h-8 text-[13px]" /></Field>
        </div>
        <Field label="Название ИП / ООО"><Input value={v("legalName") ?? ""} onChange={e => setDraft(d => ({ ...d, legalName: e.target.value }))} className="h-8 text-[13px]" /></Field>
        <BusinessSources key={`${v("legalName")}:${v("inn")}`} name={v("legalName")} inn={v("inn")} />
        <CompanyCheckPanel key={lead.companyCheckedAt ?? "none"} target={{ leadId: lead.id }} inn={v("inn")} legalType={v("legalType")} legalName={v("legalName")}
          initial={parseCompanyCheck(lead.companyCheck)} checkedAt={lead.companyCheckedAt}
          onChecked={() => (Object.keys(draft).length ? patch(draft) : load())} />
        <Field label="Реквизиты"><Textarea rows={3} value={v("requisites")} onChange={e => setDraft(d => ({ ...d, requisites: e.target.value }))} placeholder="Р/с, банк, БИК, юр. адрес" className="text-[13px] font-mono" /></Field>
        <Field label="Заметка проверяющего"><Input value={v("verifiedNote")} onChange={e => setDraft(d => ({ ...d, verifiedNote: e.target.value }))} className="h-8 text-[13px]" /></Field>
      </Block>

      {dirty && (
        <div className="sticky bottom-0 -mx-5 px-5 py-2.5 bg-white/90 backdrop-blur border-t border-black/[0.06] flex justify-end gap-2">
          <Button size="sm" variant="outline" onClick={() => setDraft({})}>Отменить</Button>
          <Button size="sm" disabled={saving} onClick={() => patch(draft)}>{saving ? "Сохраняем…" : "Сохранить"}</Button>
        </div>
      )}

      <Block title="Договор и счёт">
        <DocRow label="Договор" file={lead.contractFile} sentAt={lead.contractSentAt} busy={saving}
          onUpload={f => upload("contract", f)} onSend={() => doc("contract", "send")} onDelete={() => doc("contract", "delete")} />
        <DocRow label="Счёт" file={lead.invoiceFile} sentAt={lead.invoiceSentAt} busy={saving}
          onUpload={f => upload("invoice", f)} onSend={() => doc("invoice", "send")} onDelete={() => doc("invoice", "delete")}
          hint="Отправка счёта переводит заявку в «Ждём оплату»" />
        {lead.proofFile && (
          <div className="rounded-[10px] bg-violet-50/60 px-3 py-2 space-y-1">
            <p className="text-[11px] font-medium text-violet-700">Чек от лида</p>
            <ProofView reg={proofInfo(lead)} source="leads" compact />
          </div>
        )}
      </Block>

      {/* Договор и счёт выше — шаги воронки. Всё остальное — реквизиты,
          сканы, допсоглашения — в архив; при входе в клуб он переедет к резиденту */}
      <Block title="Прочие документы">
        <DocumentsArchive target={{ leadId: id }} hasTelegram={!!realTelegramId(lead.telegramId)} />
      </Block>

      <CrmExport leadId={id} />

      <Tasks tasks={lead.tasks} leadId={id} onChanged={async () => { await load(); onChanged(); }} admins={board.admins} />

      <Block title="Заметки">
        <Textarea rows={3} defaultValue={lead.notes} onBlur={e => e.target.value !== lead.notes && patch({ notes: e.target.value })} className="text-[13px]" placeholder="Сохраняется при потере фокуса" />
      </Block>

      <History logs={lead.stageLogs} onChanged={async () => { await load(); onChanged(); }} />
    </>
  );
}

function Verdict({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const opts = [{ k: "pending", l: "ждёт", c: "bg-amber-50 text-amber-700" }, { k: "ok", l: "ок", c: "bg-emerald-50 text-emerald-700" }, { k: "not_ok", l: "не ок", c: "bg-red-50 text-red-600" }];
  return (
    <div className="flex gap-1">
      {opts.map(o => (
        <button key={o.k} type="button" onClick={() => onChange(o.k)}
          className={cn("px-2 py-0.5 rounded-full text-[11px] font-medium transition-all", value === o.k ? o.c + " ring-1 ring-current" : "bg-black/[0.04] text-[#6e6e73]")}>
          {o.l}
        </button>
      ))}
    </div>
  );
}

// ─── Резидент ─────────────────────────────────────────────────────────────────

function UserBody({ id, card, board, onChanged, onMove, editing, onEditDone }: {
  id: string; card: BoardCard; board: Board; onChanged: () => void; onMove: (columnKey: string) => void;
  /** Форма профиля поверх панели — та же, что на полной карточке */
  editing: boolean; onEditDone: () => void;
}) {
  const [user, setUser] = useState<UserDetail | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/users/${id}/card`);
    if (r.ok) setUser(await r.json());
  }, [id]);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/users/${id}/card`, { signal: controller.signal })
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (data && !controller.signal.aborted) setUser(data); })
      .catch(() => {});
    return () => controller.abort();
  }, [id, card]);

  const now = useNow();
  if (!user) return <p className="text-[12px] text-[#86868b]">Загрузка…</p>;
  const onboardingLeft = user.onboardingUntil ? Math.ceil((new Date(user.onboardingUntil).getTime() - now) / 86_400_000) : null;
  const done = user.tasks.filter(t => t.kind === "onboarding" && t.doneAt).length;
  const total = user.tasks.filter(t => t.kind === "onboarding").length;

  const next = userNextStep(card, user);

  return (
    <>
      <Modal open={editing} onClose={onEditDone} title="Редактировать резидента" width="lg">
        {editing && (
          <UserForm
            userId={id}
            initial={userFormValues(user as unknown as Record<string, string | boolean | null>)}
            onCancel={onEditDone}
            // Сохранили — остаёмся где были: панель и доска перечитываются на месте
            onSaved={async () => { onEditDone(); await load(); onChanged(); }}
          />
        )}
      </Modal>

      <NextStep step={next} onClick={() => next?.to && onMove(next.to)} />

      <Block title="Контакты">
        <Contacts phone={user.phone} username={user.username} telegramId={user.telegramId} />
        <div className="flex flex-wrap gap-1.5 text-[11px]">
          {user.tariff && <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[#4a4a4f]">{user.tariff.title}</span>}
          <span className="rounded-full bg-black/[0.04] px-2 py-0.5 text-[#636366]">{user.paidUntil ? `оплачено до ${fmtDate(user.paidUntil)}` : "срок не заведён"}</span>
          {!user.telegramId && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-700">не заходил в бота</span>}
        </div>
        {user.bizField && <p className="text-[12px] text-[#3f3f44]"><span className="text-[#6e6e73]">Направление: </span>{user.bizField}</p>}
        {user.dialog && <Link href="/dialogs" className="inline-flex items-center gap-1 text-[12px] text-[#111] hover:underline"><MessageSquare className="h-3 w-3" />Открыть диалог</Link>}
      </Block>

      <Block title="Группы">
        <ResidentGroups userId={id} groups={board.groups} selected={user.currentGroups} onChanged={async () => { await load(); await onChanged(); }} compact />
        {user.memberships.filter(m => m.to).length > 0 && (
          <p className="text-[11px] text-[#86868b]">
            Раньше: {user.memberships.filter(m => m.to).map(m => `${m.group.name} (до ${fmtDate(m.to)})`).join(", ")}
          </p>
        )}
      </Block>

      {user.stage === "onboarding" && (
        <Block title="Внедрение">
          <div className="flex items-center gap-3">
            <div className="flex-1 h-1.5 rounded-full bg-black/[0.06] overflow-hidden">
              <div className="h-full bg-teal-500 transition-all" style={{ width: total ? `${(done / total) * 100}%` : "0%" }} />
            </div>
            <span className="text-[11px] text-[#545458] shrink-0">{done}/{total} · {onboardingLeft !== null && onboardingLeft > 0 ? `ещё ${onboardingLeft} дн.` : "срок вышел"}</span>
          </div>
        </Block>
      )}

      {user.stage === "left" && (
        <div className="rounded-[10px] bg-black/[0.04] px-3 py-2 text-[12px] text-[#3f3f44]">
          Вышел {fmtDate(user.leftAt)}{user.leftReason ? ` — ${user.leftReason}` : ""}{user.leftNote ? `. ${user.leftNote}` : ""}
        </div>
      )}

      <Block title="Юрлицо">
        <BusinessSources key={`${user.legalName}:${user.inn}`} name={user.legalName} inn={user.inn} />
        <p className="text-[12px] text-[#3f3f44]">
          {user.legalType ? LEGAL.find(l => l.key === user.legalType)?.label : <span className="text-[#86868b]">тип не указан</span>}
          {user.legalName && ` · ${user.legalName}`}{user.inn && ` · ИНН ${user.inn}`}
        </p>
        {user.requisites && <pre className="text-[11px] text-[#4a4a4f] whitespace-pre-wrap font-mono bg-black/[0.03] rounded-[8px] px-2.5 py-1.5">{user.requisites}</pre>}
        <CompanyCheckPanel key={user.companyCheckedAt ?? "none"} target={{ userId: user.id }} inn={user.inn} legalType={user.legalType} legalName={user.legalName} innInput
          initial={parseCompanyCheck(user.companyCheck)} checkedAt={user.companyCheckedAt} onChecked={() => load()} />
      </Block>

      <Block title="Договор и счёт">
        <DocumentsArchive target={{ userId: id }} hasTelegram={!!user.telegramId} onChanged={onChanged} />
      </Block>

      <Tasks tasks={user.tasks} userId={id} onChanged={async () => { await load(); onChanged(); }} admins={board.admins} />
      <History logs={user.stageLogs} onChanged={async () => { await load(); onChanged(); }} />
    </>
  );
}

// ─── Общие блоки ──────────────────────────────────────────────────────────────

function Tasks({ tasks, userId, leadId, onChanged, admins }: { tasks: Task[]; userId?: string; leadId?: string; onChanged: () => void; admins: Board["admins"] }) {
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const now = useNow();

  const toggle = async (t: Task) => {
    await fetch(`/api/tasks/${t.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ done: !t.doneAt }) });
    onChanged();
  };
  const add = async () => {
    if (!title.trim()) return;
    const r = await fetch("/api/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, userId, leadId, dueAt: due || null }) });
    if (!r.ok) { notify(await reasonOf(r)); return; }
    setTitle(""); setDue(""); setAdding(false); onChanged();
  };
  const open = tasks.filter(t => !t.doneAt);
  const closed = tasks.filter(t => t.doneAt);

  return (
    <Block title={`Задачи${open.length ? ` · ${open.length}` : ""}`} right={
      <button onClick={() => setAdding(a => !a)} className="text-[12px] text-[#111] hover:underline inline-flex items-center gap-1"><Plus className="h-3 w-3" />Добавить</button>
    }>
      {adding && (
        <div className="flex gap-1.5">
          <Input value={title} onChange={e => setTitle(e.target.value)} placeholder="Что сделать" className="h-8 text-[13px]" onKeyDown={e => e.key === "Enter" && add()} />
          <input type="date" value={due} onChange={e => setDue(e.target.value)} className="h-8 rounded-lg border border-black/10 bg-white/80 px-2 text-[12px]" />
          <Button size="sm" onClick={add} className="h-8">OK</Button>
        </div>
      )}
      {tasks.length === 0 && !adding && <p className="text-[12px] text-[#86868b]">Задач нет</p>}
      <ul className="space-y-1">
        {[...open, ...closed].map(t => {
          const overdue = t.dueAt && !t.doneAt && new Date(t.dueAt).getTime() < now;
          return (
            <li key={t.id} className="flex items-start gap-2 text-[13px]">
              <button onClick={() => toggle(t)} className={cn("mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0", t.doneAt ? "bg-[#111] border-[#111] text-white" : "border-black/20 bg-white")}>
                {t.doneAt && <Check className="h-3 w-3" />}
              </button>
              <div className="min-w-0 flex-1">
                <p className={cn("leading-tight", t.doneAt ? "line-through text-[#86868b]" : "text-[#333]")}>{t.title}</p>
                <p className={cn("text-[11px]", overdue ? "text-red-600" : "text-[#86868b]")}>
                  {t.forWhom === "resident" ? (t.sentAt ? `бот написал ${fmtDate(t.sentAt)}` : "бот напишет резиденту") : t.assignee?.name ?? (admins.length ? "не назначена" : "")}
                  {t.dueAt && ` · ${fmtDate(t.dueAt)}`}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </Block>
  );
}

/**
 * История стадий с правкой.
 *
 * Даты в истории часто расходятся с жизнью: вышел в марте, отметили в мае.
 * Поэтому дату и примечание записи можно поправить, ошибочную — удалить.
 * Даты входа и выхода в карточке резидента при этом подтягиваются за историей.
 */
function History({ logs, onChanged }: { logs: Log[]; onChanged?: () => void | Promise<void> }) {
  const [editingId, setEditingId] = useState("");
  const [when, setWhen] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  if (logs.length === 0) return null;

  const open = (l: Log) => {
    setEditingId(l.id);
    setWhen(l.createdAt.slice(0, 10));
    setNote(l.note);
  };

  const save = async (l: Log) => {
    setBusy(true);
    const r = await fetch(`/api/pipeline/history/${l.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ createdAt: when, note }),
    });
    setBusy(false);
    if (!r.ok) { notify(await reasonOf(r)); return; }
    setEditingId("");
    await onChanged?.();
  };

  const remove = async (l: Log) => {
    if (!await ask("Удалить запись из истории? Даты входа и выхода пересчитаются по оставшимся.")) return;
    setBusy(true);
    const r = await fetch(`/api/pipeline/history/${l.id}`, { method: "DELETE" });
    setBusy(false);
    if (!r.ok) { notify(await reasonOf(r)); return; }
    await onChanged?.();
  };

  return (
    <Block title="История">
      <ul className="space-y-1.5">
        {logs.map(l => editingId === l.id ? (
          <li key={l.id} className="rounded-[10px] border border-black/[0.08] bg-white/70 p-2 space-y-1.5">
            <div className="flex items-center gap-1.5">
              <Input type="date" value={when} onChange={e => setWhen(e.target.value)} className="h-7 w-[150px] text-[12px]" />
              <span className="text-[12px] text-[#636366] truncate">
                {l.from !== l.to ? `${stageName(l.from)} → ${stageName(l.to)}` : "запись"}
              </span>
            </div>
            <Input value={note} onChange={e => setNote(e.target.value)} placeholder="Примечание" className="h-7 text-[12px]" />
            <div className="flex justify-end gap-1.5">
              <Button size="sm" variant="outline" className="h-6" disabled={busy} onClick={() => setEditingId("")}>Отмена</Button>
              <Button size="sm" className="h-6" disabled={busy} onClick={() => save(l)}>{busy ? "…" : "Сохранить"}</Button>
            </div>
          </li>
        ) : (
          <li key={l.id} className="group text-[12px] text-[#3f3f44] flex gap-2 items-start">
            <span className="text-[#86868b] shrink-0 w-[92px]">{fmtDateTime(l.createdAt)}</span>
            <span className="min-w-0 flex-1">
              {l.from !== l.to ? <>{stageName(l.from)} → <b className="font-medium text-[#111]">{stageName(l.to)}</b></> : null}
              {l.note && <span className="text-[#636366]">{l.from !== l.to ? " · " : ""}{l.note}</span>}
              {l.adminName && <span className="text-[#86868b]"> — {l.adminName}</span>}
            </span>
            {onChanged && (
              <span className="flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                <button onClick={() => open(l)} title="Изменить дату или примечание"
                  className="w-5 h-5 rounded flex items-center justify-center text-[#a1a1a6] hover:text-[#111] hover:bg-black/[0.05]"><Pencil className="h-3 w-3" /></button>
                <button onClick={() => remove(l)} disabled={busy} title="Удалить запись"
                  className="w-5 h-5 rounded flex items-center justify-center text-[#a1a1a6] hover:text-red-600 hover:bg-red-50 disabled:opacity-40"><Trash2 className="h-3 w-3" /></button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </Block>
  );
}

const STAGE_NAMES: Record<string, string> = {
  new: "Новый", contacted: "В работе", approved: "Одобрен", meeting: "Встреча", verification: "Верификация", contract: "Договор",
  awaiting_payment: "Ждём оплату", awaiting_proof: "Ждём чек", proof_sent: "Чек на проверке", paid: "Оплатил", rejected: "Отказ",
  onboarding: "Внедрение", active: "В клубе", left: "Вышел",
};
const stageName = (s: string) => STAGE_NAMES[s] ?? s;

/** Что за файл чек — по расширению; серверный helper тянет fs и в клиент не годится */
function proofInfo(l: { id: string; proofFile: string | null; proofFileId: string | null; proofType: string | null }) {
  const name = (l.proofFile ?? "").toLowerCase();
  return {
    id: l.id,
    hasProof: !!(l.proofFile || l.proofFileId),
    proofIsImage: l.proofFile ? /\.(jpe?g|png|webp|gif)$/.test(name) : l.proofType === "photo",
    proofIsPdf: l.proofType === "pdf" || name.endsWith(".pdf"),
  };
}

// ─── Следующий шаг ────────────────────────────────────────────────────────────

interface Step {
  label: string;
  /** Ключ колонки для перевода или спецдействие; null — кнопка недоступна */
  to: string | null;
  /** Почему недоступна или что произойдёт */
  hint?: string;
  href?: string;
}

/**
 * Один очевидный следующий шаг вместо выпадающего списка стадий.
 * Логика воронки линейная — пусть кнопка её и ведёт. Остальные переходы
 * остаются в селекте «Стадия» для нестандартных случаев.
 */
function leadNextStep(column: string, l: LeadDetail): Step | null {
  switch (column) {
    case "new":
    case "contacted": return { label: "Одобрить заявку", to: "approved", hint: "Кому бот напишет — задаётся в настройках стадии" };
    case "approved": return { label: "Назначить встречу", to: "meeting", hint: "Укажите дату. Человеку бот о ней не пишет, если так задано в настройках стадии" };
    case "meeting": return { label: "Встреча прошла — к верификации", to: "verification" };
    case "verification":
      return l.verified === "ok"
        ? { label: "Выставить договор и счёт", to: "contract" }
        : { label: "Выставить договор и счёт", to: null, hint: l.verified === "not_ok" ? "Проверка не пройдена — переведите в отказ или поправьте вердикт" : "Сначала поставьте вердикт «ок» в блоке «Верификация»" };
    case "contract":
      if (!l.invoiceFile) return { label: "Отправить счёт", to: null, hint: "Загрузите файл счёта в блоке «Договор и счёт»" };
      if (l.invoiceSentAt) return { label: "Счёт отправлен — ждём оплату", to: "payment" };
      return { label: "Отправить счёт", to: "send_invoice", hint: "Бот продаж пришлёт файл, заявка перейдёт в «Ждём оплату»" };
    case "payment":
      return { label: "Подтвердить оплату", to: "onboarding", hint: l.proofFile ? "Чек прислан — проверьте его ниже" : "Чека ещё нет; подтвердить можно и без него" };
    case "rejected": return { label: "Вернуть в работу", to: "contacted" };
  }
  return null;
}

function userNextStep(card: BoardCard, u: UserDetail): Step | null {
  if (u.stage === "left") return { label: "Вернуть в клуб", to: "active" };
  if (u.stage === "onboarding") return { label: "Завершить внедрение", to: "active", hint: "Или само завершится по сроку" };
  if (card.column === "expiring") return { label: "Продлить членство", to: null, href: `/users/${u.id}`, hint: "Продление — в полной карточке" };
  return null;
}

function NextStep({ step, busy, onClick }: { step: Step | null; busy?: boolean; onClick: () => void }) {
  if (!step) return null;
  const disabled = busy || !step.to;
  return (
    <div className="rounded-[12px] bg-[#111] text-white px-3.5 py-3 flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[11px] uppercase tracking-wide text-white/50">Следующий шаг</p>
        {step.hint && <p className="text-[12px] text-white/70 mt-0.5 leading-snug">{step.hint}</p>}
      </div>
      {step.href ? (
        <Link href={step.href} className="shrink-0 h-8 px-3 inline-flex items-center rounded-lg bg-white text-[#111] text-[13px] font-medium hover:bg-white/90">{step.label}</Link>
      ) : (
        <button onClick={onClick} disabled={disabled} className={cn("shrink-0 h-8 px-3 rounded-lg text-[13px] font-medium transition-colors", disabled ? "bg-white/15 text-white/40 cursor-not-allowed" : "bg-white text-[#111] hover:bg-white/90")}>
          {step.label}
        </button>
      )}
    </div>
  );
}
