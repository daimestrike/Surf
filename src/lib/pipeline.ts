/**
 * Воронка резидента — одна шкала от первого касания до выхода из клуба.
 *
 * До этого путь человека был разорван на два несвязанных статуса: Lead.status
 * в продажах и User.status в резидентах. Здесь обе половины описаны как одна
 * лента стадий; канбан, карточка, бот и планировщик читают её отсюда и никто
 * не хранит свою копию списка.
 *
 * Стадии заявки (Lead.status):
 *   new → contacted → approved → meeting → verification → contract
 *   → awaiting_payment / awaiting_proof / proof_sent → paid   (↘ rejected)
 *
 * Стадии резидента (User.stage):
 *   onboarding → active → left
 *
 * «Истекает» и «просрочено» — не стадии, а состояние членства (paidUntil):
 * их считает membershipState(), а канбан показывает отдельной колонкой.
 */

import { APP_LEAD_NO_TELEGRAM, isAppLead, realTelegramId } from "./app-lead";
import { prisma } from "./prisma";
import { parseManagerIds } from "./notify-manager";
import { phoneDigits } from "./invite";
import { extendedUntil, formatUntil, membershipState } from "./membership";
import { mskParts } from "./msk";

/** Номер календарного дня по МСК — сравнивать даты без времени суток */
const mskDayNumber = (d: Date) => { const p = mskParts(d); return Math.floor(Date.UTC(p.year, p.month, p.day) / 86_400_000); };
import { sendToTelegram } from "./tg-send";
import { addUserToGroup } from "./club-groups";
import { findUnboundCardByUsername } from "./duplicates";

export type LeadStage =
  | "new" | "contacted" | "approved" | "meeting" | "verification" | "contract"
  | "awaiting_payment" | "awaiting_proof" | "proof_sent" | "paid" | "rejected";

export type UserStage = "onboarding" | "active" | "left";

export const LEAD_STAGES: LeadStage[] = [
  "new", "contacted", "approved", "meeting", "verification", "contract",
  "awaiting_payment", "awaiting_proof", "proof_sent", "paid", "rejected",
];
export const USER_STAGES: UserStage[] = ["onboarding", "active", "left"];

/** Колонка канбана. Одна колонка может объединять несколько стадий (оплата) */
export interface Column {
  key: string;
  label: string;
  hint: string;
  /** Чья это колонка: заявки или резиденты */
  side: "lead" | "user";
  /** Какие стадии в неё попадают */
  stages: string[];
  /** Куда переводить при перетаскивании в колонку. Пусто — колонка вычисляемая */
  dropTo: string | null;
  tone: string;
  /** Прячем в конец, свёрнутой: отказ и выход — не рабочие колонки */
  terminal?: boolean;
  /** Бот пишет человеку при попадании в колонку. По умолчанию — нет */
  notifyResident?: boolean;
  /** Ответственному приходит уведомление о переходе. По умолчанию — нет */
  notifyStaff?: boolean;
}

export const COLUMNS: Column[] = [
  { key: "new",          label: "Новые",             hint: "Написали боту продаж", side: "lead", stages: ["new"], dropTo: "new", tone: "bg-black/5 text-[#4a4a4f]" },
  { key: "contacted",    label: "В работе",          hint: "Выбрал тариф, идёт разговор", side: "lead", stages: ["contacted"], dropTo: "contacted", tone: "bg-sky-50 text-sky-700" },
  { key: "approved",     label: "Одобрен",           hint: "Клуб готов принять — зовём на встречу", side: "lead", stages: ["approved"], dropTo: "approved", tone: "bg-indigo-50 text-indigo-700", notifyResident: true },
  // Встреча с основателями — внутренняя кухня: человеку о ней бот не пишет
  { key: "meeting",      label: "Встреча с основателями", hint: "Назначена или прошла", side: "lead", stages: ["meeting"], dropTo: "meeting", tone: "bg-violet-50 text-violet-700" },
  { key: "verification", label: "Верификация",       hint: "ИП / ООО, ИНН, реквизиты", side: "lead", stages: ["verification"], dropTo: "verification", tone: "bg-fuchsia-50 text-fuchsia-700" },
  { key: "contract",     label: "Договор и счёт",    hint: "Выставлены по тарифу", side: "lead", stages: ["contract"], dropTo: "contract", tone: "bg-orange-50 text-orange-700" },
  { key: "payment",      label: "Ждём оплату",       hint: "Счёт отправлен, чек на проверке", side: "lead", stages: ["awaiting_payment", "awaiting_proof", "proof_sent"], dropTo: "awaiting_payment", tone: "bg-amber-50 text-amber-700" },
  { key: "onboarding",   label: "Внедрение",         hint: "Первые две недели в клубе", side: "user", stages: ["onboarding"], dropTo: "onboarding", tone: "bg-teal-50 text-teal-700" },
  { key: "active",       label: "В клубе",           hint: "Действующие резиденты", side: "user", stages: ["active"], dropTo: "active", tone: "bg-emerald-50 text-emerald-700" },
  { key: "expiring",     label: "Истекает / просрочено", hint: "Считается по дате «оплачено до»", side: "user", stages: [], dropTo: null, tone: "bg-red-50 text-red-600" },
  { key: "left",         label: "Вышли",             hint: "С причиной выхода", side: "user", stages: ["left"], dropTo: "left", tone: "bg-black/5 text-[#636366]", terminal: true },
  { key: "rejected",     label: "Отказ",             hint: "Не дошли до клуба", side: "lead", stages: ["rejected"], dropTo: "rejected", tone: "bg-red-50 text-red-600", terminal: true },
];

export const columnOf = (key: string) => COLUMNS.find(c => c.key === key);

/**
 * Колонки с правками менеджера поверх кода: название и кого оповещать.
 * Набор и порядок колонок остаются кодовыми — это часть логики воронки.
 */
export async function loadColumns(): Promise<Column[]> {
  const rows = await prisma.pipelineColumn.findMany();
  const byKey = new Map(rows.map(r => [r.key, r]));
  return COLUMNS.map(c => {
    const o = byKey.get(c.key);
    return o
      ? { ...c, label: o.label.trim() || c.label, notifyResident: o.notifyResident, notifyStaff: o.notifyStaff }
      : c;
  });
}

/** Настройки колонки, в которую попадает стадия */
export async function columnForStage(stage: string): Promise<Column | undefined> {
  const cols = await loadColumns();
  return cols.find(c => c.stages.includes(stage));
}

/** Подпись стадии для карточек и журнала */
export function stageLabel(stage: string): string {
  const col = COLUMNS.find(c => c.stages.includes(stage));
  if (!col) return stage;
  if (col.key === "payment") {
    return stage === "proof_sent" ? "Чек на проверке" : stage === "awaiting_proof" ? "Ждём чек" : "Ждём оплату";
  }
  return col.label;
}

/** В какой колонке заявка */
export function leadColumn(status: string): string {
  return COLUMNS.find(c => c.side === "lead" && c.stages.includes(status))?.key ?? "new";
}

/** В какой колонке резидент. Активный с истекающим членством уходит в «Истекает» */
export function userColumn(u: { stage: string; paidUntil: Date | string | null; isStaff?: boolean }): string {
  if (u.stage === "left") return "left";
  if (u.stage === "onboarding") return "onboarding";
  if (!u.isStaff) {
    const state = membershipState(u.paidUntil);
    if (state === "expiring" || state === "expired") return "expiring";
  }
  return "active";
}

export const LEGAL_TYPES = [
  { key: "ip",            label: "ИП" },
  { key: "ooo",           label: "ООО" },
  { key: "self_employed", label: "Самозанятый" },
  { key: "none",          label: "Физлицо" },
] as const;

export const legalLabel = (key: string | null | undefined) =>
  LEGAL_TYPES.find(t => t.key === key)?.label ?? "";

// ─── Переходы ─────────────────────────────────────────────────────────────────

export interface MoveOptions {
  adminName: string;
  note?: string;
  /** Для rejected / left — код причины */
  reason?: string;
  /** Для meeting — дата встречи */
  meetingAt?: Date | null;
  /** Для left — когда человек вышел на самом деле. Можно задним числом; нет — сегодня */
  leftAt?: Date;
  /** Для paid — принять в клуб без оплаты: срок членства и платёж не записываем */
  noPayment?: boolean;
}

export interface MoveResult {
  ok: boolean;
  error?: string;
  /** Заявка стала резидентом: id карточки */
  userId?: string;
  /** Что ушло человеку в Telegram и дошло ли */
  notified?: boolean;
  notifyError?: string;
  paidUntil?: Date | null;
}

const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const fmtDate = (d: Date) =>
  d.toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });

/**
 * Перевод заявки на стадию. Кроме записи статуса — журнал, уведомление лиду
 * в бота продаж и, для `paid`, превращение в резидента.
 */
export async function moveLead(leadId: string, to: string, opts: MoveOptions): Promise<MoveResult> {
  if (!LEAD_STAGES.includes(to as LeadStage)) return { ok: false, error: `Неизвестная стадия: ${to}` };
  const lead = await prisma.lead.findUnique({ where: { id: leadId }, include: { tariff: true } });
  if (!lead) return { ok: false, error: "Заявка не найдена" };
  if (lead.status === "paid") {
    // Повторное подтверждение начислило бы срок ещё раз
    return to === "paid"
      ? { ok: true, userId: lead.userId ?? undefined }
      : { ok: false, error: "Заявка уже стала резидентом — двигайте карточку резидента" };
  }
  if (to === "rejected" && !opts.reason) return { ok: false, error: "Укажите причину отказа" };

  if (to === "paid") return admitLead(lead, opts);

  const from = lead.status;
  await prisma.lead.update({
    where: { id: leadId },
    data: {
      status: to,
      stageChangedAt: new Date(),
      ...(to === "rejected" ? { rejectReason: opts.reason } : {}),
      ...(to === "meeting" && opts.meetingAt !== undefined ? { meetingAt: opts.meetingAt } : {}),
    },
  });
  await prisma.stageLog.create({
    data: { leadId, from, to, adminName: opts.adminName, note: opts.note ?? (opts.reason ? `Причина: ${opts.reason}` : "") },
  });

  // Кому писать — решает настройка колонки, а не код. Резиденту пишет бот
  // продаж, тот, с которым он уже говорил. Внутренние этапы (встреча с
  // основателями) человеку не показываем — это кухня, а не событие для него
  const column = await columnForStage(to);
  let notified: boolean | undefined;
  let notifyError: string | undefined;
  const say = async (text: string) => {
    if (!column?.notifyResident) return;
    if (isAppLead(lead.telegramId)) { notified = false; notifyError = APP_LEAD_NO_TELEGRAM; return; }
    const r = await sendToTelegram(lead.telegramId, text, lead.botId);
    notified = r.ok;
    notifyError = r.ok ? undefined : r.error;
  };

  if (to === "approved" && from !== "approved") {
    // Без упоминания встречи: что будет дальше — расскажет менеджер
    await say(
      `✅ <b>${esc(lead.firstName)}, ваша заявка одобрена!</b>\n\n` +
      `Менеджер напишет вам и расскажет о следующих шагах.`
    );
  } else if (to === "meeting" && opts.meetingAt) {
    await say(
      `📅 <b>Встреча назначена</b>\n\n${fmtDate(opts.meetingAt)} по Москве.\n` +
      `Если время не подходит — просто ответьте на это сообщение.`
    );
  }

  if (column?.notifyStaff) {
    await notifyAdmin(
      lead.assigneeId,
      `📌 <b>${esc(`${lead.firstName}${lead.lastName ? " " + lead.lastName : ""}`)}</b> → «${esc(column.label)}»` +
      (opts.adminName ? `\nПеревёл: ${esc(opts.adminName)}` : "") +
      (opts.note ? `\n${esc(opts.note)}` : "")
    );
  }

  return { ok: true, notified, notifyError };
}

type LeadWithTariff = NonNullable<Awaited<ReturnType<typeof prisma.lead.findUnique>>> & {
  tariff: { id: string; title: string; price: number; months: number } | null;
};

/**
 * Оплата подтверждена: заявка становится резидентом.
 *
 * Telegram ID уже есть — он один и тот же во всех ботах, поэтому карточка
 * заводится сразу опознаваемой. Клубный бот узнает человека по ID при первом
 * /start. Ссылку присылает бот продаж: клубный писать первым не может.
 *
 * Дальше запускается внедрение: срок из настроек, задачи из шаблона шагов,
 * группа — та, что менеджер наметил в заявке.
 */
export async function admitLead(lead: LeadWithTariff, opts: MoveOptions): Promise<MoveResult> {
  const digits = lead.phoneDigits ?? phoneDigits(lead.phone);
  const settings = await prisma.botSettings.findUnique({ where: { id: "singleton" } });
  const onboardingDays = settings?.onboardingDays ?? 14;
  const now = new Date();
  const onboardingUntil = new Date(now.getTime() + onboardingDays * 86_400_000);

  // Человек мог уже быть в базе: писал клубному боту или его завёл менеджер
  // У заявки из приложения вместо Telegram ID метка — в карточку её не пишем
  const tgId = realTelegramId(lead.telegramId);
  const existing =
    (tgId ? await prisma.user.findUnique({ where: { telegramId: tgId } }) : null) ??
    (digits ? await prisma.user.findFirst({ where: { phoneDigits: digits, telegramId: null } }) : null) ??
    (await findUnboundCardByUsername(lead.username));

  const legal = {
    legalType: lead.legalType, legalName: lead.legalName, inn: lead.inn, requisites: lead.requisites,
    companyCheck: lead.companyCheck, companyCheckedAt: lead.companyCheckedAt,
  };

  const user = existing
    ? await prisma.user.update({
        where: { id: existing.id },
        data: {
          telegramId: tgId ?? existing.telegramId,
          username: lead.username ?? existing.username,
          phone: existing.phone ?? lead.phone,
          phoneDigits: existing.phoneDigits ?? digits,
          status: "active",
          inviteCode: null,
          stage: "onboarding", stageChangedAt: now, onboardingUntil,
          assigneeId: lead.assigneeId ?? existing.assigneeId,
          legalType: existing.legalType ?? legal.legalType,
          legalName: existing.legalName ?? legal.legalName,
          inn: existing.inn ?? legal.inn,
          requisites: existing.requisites || legal.requisites,
          companyCheck: existing.companyCheck ?? legal.companyCheck,
          companyCheckedAt: existing.companyCheckedAt ?? legal.companyCheckedAt,
          leftAt: null, leftReason: null, leftNote: "",
        },
      })
    : await prisma.user.create({
        data: {
          telegramId: tgId,
          username: lead.username,
          firstName: lead.firstName,
          lastName: lead.lastName,
          phone: lead.phone,
          phoneDigits: digits,
          status: "active",
          source: "sales",
          stage: "onboarding", stageChangedAt: now, onboardingUntil,
          assigneeId: lead.assigneeId,
          ...legal,
        },
      });

  let membershipUntil: Date | null = null;
  const paidMonths = opts.noPayment ? 0 : lead.tariff?.months ?? 0;
  if (paidMonths > 0) {
    const until = extendedUntil(user.paidUntil, paidMonths);
    await prisma.user.update({ where: { id: user.id }, data: { paidUntil: until, tariffId: lead.tariffId } });
    await prisma.membershipLog.create({
      data: {
        userId: user.id, from: user.paidUntil, until, months: paidMonths,
        amount: lead.tariff?.price ?? 0, tariffId: lead.tariffId, source: "sales",
        adminName: opts.adminName,
        note: `Оплата заявки${lead.tariff ? `, тариф «${lead.tariff.title}»` : ""}`,
      },
    });
    membershipUntil = until;
  } else if (lead.tariffId) {
    await prisma.user.update({ where: { id: user.id }, data: { tariffId: lead.tariffId } });
  }

  await prisma.lead.update({ where: { id: lead.id }, data: { status: "paid", userId: user.id, stageChangedAt: now } });
  await prisma.stageLog.create({ data: { leadId: lead.id, from: lead.status, to: "paid", adminName: opts.adminName, note: opts.note ?? "" } });
  await prisma.stageLog.create({ data: { userId: user.id, from: existing ? existing.stage : "—", to: "onboarding", adminName: opts.adminName, note: "Вход по заявке" } });

  await moveLeadDocuments(lead, user.id, opts.adminName);
  if (lead.targetGroupId) await addUserToGroup(user.id, lead.targetGroupId, "Из заявки");
  await createOnboardingTasks(user.id, user.assigneeId, now);

  // Приглашение в клуб — ссылка ведёт в клубного бота
  const club = await prisma.bot.findFirst({ where: { isPrimary: true } });
  let notified = false;
  let notifyError = "";
  if (!tgId) {
    notifyError = "Заявка из приложения: приглашение в Telegram не отправлено. Резидент входит в приложение по номеру телефона";
  } else if (!club?.username) {
    notifyError = "Не удалось отправить приглашение: у клубного бота ещё не известен @username";
  } else {
    const r = await sendToTelegram(
      lead.telegramId,
      (opts.noPayment ? `🎉 <b>Вы приняты в клуб!</b>\n\n` : `🎉 <b>Оплата подтверждена!</b>\n\n`) +
      `Добро пожаловать в «Квантум», ${esc(lead.firstName)}.\n\n` +
      (membershipUntil ? `Членство активно до <b>${formatUntil(membershipUntil)}</b>.\n\n` : "") +
      `Вход в клуб — здесь: https://t.me/${club.username}\nНажмите «Старт», и бот сразу вас узнает.`,
      lead.botId
    );
    notified = r.ok;
    if (!r.ok) notifyError = r.error ?? "Telegram не принял сообщение";
  }

  return { ok: true, userId: user.id, notified, notifyError, paidUntil: membershipUntil };
}

/**
 * Документы заявки — в архив резидента.
 *
 * Договор и счёт из слотов воронки становятся записями архива (файл тот же,
 * копировать незачем), а прочие документы заявки получают userId. Заявка свои
 * ссылки сохраняет: из воронки они видны так же, как раньше.
 */
async function moveLeadDocuments(
  lead: { id: string; contractFile: string | null; contractSentAt: Date | null; invoiceFile: string | null; invoiceSentAt: Date | null },
  userId: string,
  adminName: string
): Promise<void> {
  await prisma.document.updateMany({ where: { leadId: lead.id, userId: null }, data: { userId } });
  const slots = [
    { kind: "contract", file: lead.contractFile, sentAt: lead.contractSentAt, title: "Договор" },
    { kind: "invoice", file: lead.invoiceFile, sentAt: lead.invoiceSentAt, title: "Счёт" },
  ];
  for (const s of slots) {
    if (!s.file) continue;
    // Повторный вход по той же заявке не должен плодить копии
    if (await prisma.document.findFirst({ where: { userId, file: s.file } })) continue;
    await prisma.document.create({
      data: { userId, leadId: lead.id, kind: s.kind, title: `${s.title} (из заявки)`, file: s.file, sentAt: s.sentAt, uploadedBy: adminName },
    });
  }
}

/**
 * Перевод резидента по стадиям клуба. Выход — с обязательной причиной,
 * возвращение из «вышел» — снова в внедрение или в активные.
 */
export async function moveUser(userId: string, to: string, opts: MoveOptions): Promise<MoveResult> {
  if (!USER_STAGES.includes(to as UserStage)) return { ok: false, error: `Неизвестная стадия: ${to}` };
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { ok: false, error: "Резидент не найден" };
  if (to === "left" && !opts.reason) return { ok: false, error: "Укажите причину выхода" };
  if (user.stage === to) return { ok: true };

  const now = new Date();
  // Выход часто отмечают позже, чем он случился: человек ушёл в марте, а в
  // панели это всплыло в мае. Дата в будущем — уже не факт, а план: её не берём.
  // Сравниваем по дням МСК: выбранное «сегодня» — это полдень, и утром оно
  // формально ещё впереди
  const leftDay = opts.leftAt ? mskDayNumber(opts.leftAt) : mskDayNumber(now);
  if (to === "left" && leftDay > mskDayNumber(now)) {
    return { ok: false, error: "Дата выхода не может быть в будущем" };
  }
  const retro = to === "left" && leftDay < mskDayNumber(now);
  const leftAt = retro && opts.leftAt ? opts.leftAt : now;
  const settings = to === "onboarding" ? await prisma.botSettings.findUnique({ where: { id: "singleton" } }) : null;

  await prisma.user.update({
    where: { id: userId },
    data: {
      stage: to,
      stageChangedAt: now,
      ...(to === "left"
        ? { leftAt, leftReason: opts.reason, leftNote: opts.note ?? "", status: "blocked" }
        : { leftAt: null, leftReason: null, leftNote: "" }),
      // Доступ к боту закрывается на выходе и открывается на возврате. Перевод
      // между внедрением и активными блокировку, поставленную руками, не снимает
      ...(user.stage === "left" && to !== "left" ? { status: "active" } : {}),
      ...(to === "onboarding"
        ? { onboardingUntil: new Date(now.getTime() + (settings?.onboardingDays ?? 14) * 86_400_000) }
        : { onboardingUntil: null }),
    },
  });
  const logNote = opts.note ?? (opts.reason ? `Причина: ${opts.reason}` : "");
  await prisma.stageLog.create({
    data: {
      userId, from: user.stage, to, adminName: opts.adminName,
      // Журнал пишется сегодня — фактическую дату выхода оставляем в заметке
      note: retro ? [`Дата выхода: ${formatUntil(leftAt)}`, logNote].filter(Boolean).join(". ") : logNote,
    },
  });

  if (to === "left") {
    // Из групп выходит тоже — состав групп должен быть живым. Дата та же, что
    // у выхода, но не раньше вступления в группу: иначе участие «закончилось
    // до начала»
    const open = await prisma.groupMembership.findMany({ where: { userId, to: null }, select: { id: true, from: true } });
    for (const m of open) {
      await prisma.groupMembership.update({
        where: { id: m.id },
        data: { to: m.from.getTime() > leftAt.getTime() ? m.from : leftAt },
      });
    }
    await prisma.task.updateMany({ where: { userId, doneAt: null }, data: { doneAt: now } });
  }
  if (to === "onboarding" && user.stage !== "onboarding") {
    await createOnboardingTasks(userId, user.assigneeId, now);
  }

  // Оповещения по настройке колонки — как у заявок
  const column = await columnForStage(to);
  const name = `${user.firstName}${user.lastName ? " " + user.lastName : ""}`;
  if (column?.notifyResident && user.telegramId && to !== "left") {
    // Вышедшему бот уже не пишет — доступ закрыт
    await sendToTelegram(user.telegramId, `ℹ️ ${esc(name)}, ваш статус в клубе: <b>${esc(column.label)}</b>.`);
  }
  if (column?.notifyStaff) {
    await notifyAdmin(
      user.assigneeId,
      `📌 <b>${esc(name)}</b> → «${esc(column.label)}»` +
      (opts.adminName ? `\nПеревёл: ${esc(opts.adminName)}` : "") +
      (opts.reason ? `\nПричина: ${esc(opts.reason)}` : "") +
      (opts.note ? `\n${esc(opts.note)}` : "")
    );
  }
  return { ok: true };
}

/** Задачи внедрения по шаблону шагов — считая от даты входа */
export async function createOnboardingTasks(userId: string, assigneeId: string | null, from: Date): Promise<number> {
  const steps = await prisma.onboardingStep.findMany({ where: { isActive: true }, orderBy: [{ dayOffset: "asc" }, { order: "asc" }] });
  if (steps.length === 0) return 0;
  // Старые незакрытые задачи внедрения снимаем: повторный вход заводит их заново
  await prisma.task.deleteMany({ where: { userId, kind: "onboarding", doneAt: null } });
  await prisma.task.createMany({
    data: steps.map(s => ({
      userId, assigneeId, kind: "onboarding", forWhom: s.forWhom,
      title: s.title, message: s.message,
      dueAt: new Date(from.getTime() + s.dayOffset * 86_400_000),
    })),
  });
  return steps.length;
}

/** Передача заявки или резидента другому сотруднику — с уведомлением ему в Telegram */
export async function assign(
  kind: "lead" | "user", id: string, assigneeId: string | null, byName: string
): Promise<{ ok: boolean; error?: string; notified?: boolean }> {
  const admin = assigneeId ? await prisma.user.findFirst({ where: { id: assigneeId, isStaff: true } }) : null;
  if (assigneeId && !admin) return { ok: false, error: "Сотрудник не найден: ответственным может быть только карточка с галочкой «Сотрудник»" };
  const adminName = admin ? `${admin.firstName} ${admin.lastName ?? ""}`.trim() : "";

  let name = "";
  if (kind === "lead") {
    const l = await prisma.lead.update({ where: { id }, data: { assigneeId } });
    name = `${l.firstName} ${l.lastName ?? ""}`.trim();
    await prisma.stageLog.create({ data: { leadId: id, from: l.status, to: l.status, adminName: byName, note: admin ? `Передано: ${adminName}` : "Ответственный снят" } });
  } else {
    const u = await prisma.user.update({ where: { id }, data: { assigneeId } });
    name = `${u.firstName} ${u.lastName ?? ""}`.trim();
    await prisma.stageLog.create({ data: { userId: id, from: u.stage, to: u.stage, adminName: byName, note: admin ? `Передано: ${adminName}` : "Ответственный снят" } });
  }
  // Незакрытые задачи переходят вместе с человеком
  await prisma.task.updateMany({ where: kind === "lead" ? { leadId: id, doneAt: null } : { userId: id, doneAt: null }, data: { assigneeId } });

  let notified: boolean | undefined;
  if (admin?.telegramId) {
    const r = await notifyAdmin(admin.id, `📨 <b>Вам передали ${kind === "lead" ? "заявку" : "резидента"}</b>\n${esc(name)}\nОт: ${esc(byName)}`);
    notified = r.ok;
  }
  return { ok: true, notified };
}

/** Личное уведомление сотруднику (User.isStaff). Нет Telegram ID — уходит общему менеджеру клубного бота */
export async function notifyAdmin(staffId: string | null, text: string): Promise<{ ok: boolean; error?: string }> {
  const admin = staffId ? await prisma.user.findUnique({ where: { id: staffId }, select: { telegramId: true } }) : null;
  const own = admin?.telegramId?.trim() ?? "";
  if (own) return sendToTelegram(own, text);
  const club = await prisma.bot.findFirst({ where: { isPrimary: true }, select: { managerTelegramId: true } });
  const ids = parseManagerIds(club?.managerTelegramId);
  if (!ids.length) return { ok: false, error: "Некому отправить: ни у сотрудника, ни у бота нет Telegram ID" };
  let last: { ok: boolean; error?: string } = { ok: false };
  let any = false;
  for (const id of ids) { last = await sendToTelegram(id, text); any ||= last.ok; }
  return any ? { ok: true } : last;
}
