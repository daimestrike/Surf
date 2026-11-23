import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "./prisma";
import { formatMsk, parseDateInput, toMskInputValue } from "./msk";
import { FinanceError, financeDate, moscowDate, toMinor } from "./finance/domain";
import { formatPeriod } from "./mastermind-view";
import { phoneDigits } from "./invite";

const money = z.union([z.string(), z.number()]);
const meetingSchema = z.object({
  groupId: z.string().min(1, "Выберите группу"),
  title: z.string().trim().min(1, "Укажите название").max(200),
  description: z.string().trim().max(10000).default(""),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Укажите дату и время по МСК"),
  /** Окончание — для встреч на несколько часов или дней. Пусто — не указано */
  endDate: z.string().regex(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})?$/, "Укажите дату и время окончания по МСК").default(""),
  location: z.string().trim().max(1000).default(""),
  price: money,
  previousId: z.string().optional(),
}).strict();

const participantSelect = { id: true, firstName: true, lastName: true, phone: true, username: true, bizField: true };
export const mastermindInclude = {
  group: { select: { id: true, name: true, isActive: true } },
  registrations: { orderBy: { createdAt: "asc" as const }, include: { user: { select: participantSelect }, invoice: {
    include: { payments: { orderBy: { createdAt: "desc" as const } } },
  } } },
  guests: { orderBy: { createdAt: "asc" as const } },
} satisfies Prisma.MastermindMeetingInclude;

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new FinanceError(result.error.issues[0]?.message || "Проверьте данные");
  return result.data;
}

/** SQLite write lock precedes reads, so competing manual payments see the same balance. */
async function write<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(async tx => {
        await tx.$executeRaw`UPDATE "MastermindMeeting" SET "id" = "id" WHERE "id" = '__write_lock__'`;
        return work(tx);
      }, { maxWait: 10000, timeout: 15000 });
    } catch (error) {
      if (attempt >= 3 || !(error instanceof Prisma.PrismaClientKnownRequestError) ||
          !["P1008", "P2028", "P2034"].includes(error.code)) throw error;
      await new Promise(resolve => setTimeout(resolve, 80 * (attempt + 1)));
    }
  }
}

async function meetingOrThrow(tx: Prisma.TransactionClient, id: string) {
  const meeting = await tx.mastermindMeeting.findUnique({ where: { id } });
  if (!meeting) throw new FinanceError("Встреча не найдена", 404);
  return meeting;
}

const activeResident = { isStaff: false, isDuplicate: false, stage: { not: "left" }, status: "active" } satisfies Prisma.UserWhereInput;

/**
 * Записать резидента на встречу. Участник группы — обычной записью; резидент
 * из другой группы — гостем (только если guests разрешены: автоматическое
 * наполнение встречи берёт одну группу)
 */
async function register(tx: Prisma.TransactionClient, meetingId: string, userId: string, guests = false) {
  const meeting = await meetingOrThrow(tx, meetingId);
  if (!meeting.isActive) throw new FinanceError("Встреча в архиве", 409);
  const member = await tx.groupMembership.findFirst({ where: { groupId: meeting.groupId, userId, to: null, user: activeResident } });
  if (!member && !guests) throw new FinanceError("Добавить можно только действующего участника этой группы", 409);
  if (!member && !await tx.user.findFirst({ where: { id: userId, ...activeResident }, select: { id: true } })) {
    throw new FinanceError("Гостем можно пригласить только действующего резидента клуба", 409);
  }
  return tx.mastermindRegistration.upsert({ where: { meetingId_userId: { meetingId, userId } },
    create: { meetingId, userId, isGuest: !member }, update: { cancelled: false, isGuest: !member } });
}

/** Начало и конец встречи из формы. Конец необязателен, но если есть — позже начала */
function meetingPeriod(input: { date: string; endDate: string }) {
  const date = parseDateInput(input.date);
  if (!date || toMskInputValue(date) !== input.date) throw new FinanceError("Некорректная дата встречи");
  if (!input.endDate) return { date, endDate: null };
  const endDate = parseDateInput(input.endDate);
  if (!endDate || toMskInputValue(endDate) !== input.endDate) throw new FinanceError("Некорректная дата окончания");
  if (endDate <= date) throw new FinanceError("Окончание должно быть позже начала");
  return { date, endDate };
}

export async function createMastermind(body: unknown) {
  const input = parse(meetingSchema, body);
  const { date, endDate } = meetingPeriod(input);
  const priceMinor = toMinor(input.price);
  return write(async tx => {
    const group = await tx.clubGroup.findUnique({ where: { id: input.groupId } });
    if (!group?.isActive) throw new FinanceError("Выберите действующую группу", 404);
    if (input.previousId) {
      const previous = await meetingOrThrow(tx, input.previousId);
      if (previous.groupId !== group.id) throw new FinanceError("Следующая встреча должна относиться к той же группе");
      if (date <= previous.date) throw new FinanceError("Следующая встреча должна быть позже предыдущей");
    }
    const meeting = await tx.mastermindMeeting.create({ data: { groupId: input.groupId, title: input.title,
      description: input.description, location: input.location, previousId: input.previousId, date, endDate, priceMinor } });
    const members = await tx.groupMembership.findMany({ where: { groupId: group.id, to: null,
      user: { isStaff: false, isDuplicate: false, stage: { not: "left" }, status: "active" } }, select: { userId: true } });
    for (const userId of new Set(members.map(m => m.userId))) await register(tx, meeting.id, userId);
    return tx.mastermindMeeting.findUniqueOrThrow({ where: { id: meeting.id }, include: mastermindInclude });
  });
}

export async function updateMastermind(id: string, body: unknown) {
  const archive = z.object({ isActive: z.boolean() }).strict().safeParse(body);
  if (archive.success) return write(async tx => {
    await meetingOrThrow(tx, id);
    return tx.mastermindMeeting.update({ where: { id }, data: archive.data });
  });
  const input = parse(meetingSchema.omit({ groupId: true, previousId: true }), body);
  const { date, endDate } = meetingPeriod(input);
  return write(async tx => {
    await meetingOrThrow(tx, id);
    // Already issued invoices retain their agreed price and payment history.
    return tx.mastermindMeeting.update({ where: { id }, data: { title: input.title, description: input.description,
      location: input.location, date, endDate, priceMinor: toMinor(input.price) } });
  });
}

export async function addMastermindParticipant(id: string, body: unknown) {
  const input = parse(z.object({ userId: z.string().min(1) }).strict(), body);
  return write(async tx => {
    const existing = await tx.mastermindRegistration.findUnique({ where: { meetingId_userId: { meetingId: id, userId: input.userId } } });
    if (existing && !existing.cancelled) throw new FinanceError("Этот резидент уже на встрече", 409);
    return register(tx, id, input.userId, true);
  });
}

export async function updateMastermindParticipant(id: string, registrationId: string, body: unknown) {
  const input = parse(z.object({ attended: z.boolean().nullable().optional(), cancelled: z.boolean().optional(),
    note: z.string().trim().max(5000).optional() }).strict().refine(v => Object.keys(v).length > 0, "Укажите изменение"), body);
  return write(async tx => {
    const reg = await tx.mastermindRegistration.findFirst({ where: { id: registrationId, meetingId: id }, include: { invoice: true } });
    if (!reg) throw new FinanceError("Участник не найден", 404);
    if (input.cancelled === true && (reg.invoice?.paidMinor ?? 0) > 0) throw new FinanceError("Сначала оформите возврат оплаты", 409);
    if (input.cancelled === false) await register(tx, id, reg.userId, reg.isGuest);
    if ((input.cancelled ?? reg.cancelled) && input.attended != null) throw new FinanceError("Участие отменено", 409);
    return tx.mastermindRegistration.update({ where: { id: reg.id }, data: { ...input, ...(input.cancelled ? { attended: null } : {}) } });
  });
}

const guestSchema = z.object({
  firstName: z.string().trim().min(1, "Укажите имя гостя").max(100),
  lastName: z.string().trim().max(100).default(""),
  phone: z.string().trim().max(40).default(""),
  note: z.string().trim().max(2000).default(""),
}).strict();

/**
 * Гость не из клуба. Номер резидента гостем не записываем — человек должен
 * остаться с одной карточкой: такого приглашают из списка резидентов
 */
export async function addMastermindGuest(meetingId: string, body: unknown, actor: string) {
  const input = parse(guestSchema, body);
  const digits = phoneDigits(input.phone || null);
  return write(async tx => {
    const meeting = await meetingOrThrow(tx, meetingId);
    if (!meeting.isActive) throw new FinanceError("Встреча в архиве", 409);
    if (digits) {
      const resident = await tx.user.findFirst({ where: { phoneDigits: digits, isDuplicate: false }, select: { firstName: true, lastName: true } });
      if (resident) throw new FinanceError(`Этот телефон у резидента ${[resident.firstName, resident.lastName].filter(Boolean).join(" ")} — пригласите его из списка резидентов`, 409);
      const twice = await tx.mastermindGuest.findFirst({ where: { meetingId, phoneDigits: digits }, select: { firstName: true } });
      if (twice) throw new FinanceError(`Гость с этим телефоном уже записан: ${twice.firstName}`, 409);
    }
    return tx.mastermindGuest.create({ data: { meetingId, firstName: input.firstName, lastName: input.lastName || null,
      phone: input.phone || null, phoneDigits: digits, note: input.note, addedBy: actor } });
  });
}

export async function updateMastermindGuest(meetingId: string, guestId: string, body: unknown) {
  const input = parse(z.object({ attended: z.boolean().nullable().optional(), note: z.string().trim().max(2000).optional() })
    .strict().refine(v => Object.keys(v).length > 0, "Укажите изменение"), body);
  return write(async tx => {
    const guest = await tx.mastermindGuest.findFirst({ where: { id: guestId, meetingId } });
    if (!guest) throw new FinanceError("Гость не найден", 404);
    return tx.mastermindGuest.update({ where: { id: guestId }, data: input });
  });
}

/** Гостя удаляем насовсем: ни счетов, ни истории у него нет */
export async function deleteMastermindGuest(meetingId: string, guestId: string) {
  return write(async tx => {
    const guest = await tx.mastermindGuest.findFirst({ where: { id: guestId, meetingId } });
    if (!guest) throw new FinanceError("Гость не найден", 404);
    await tx.mastermindGuest.delete({ where: { id: guestId } });
    return { ok: true };
  });
}

export async function issueMastermindInvoice(id: string, registrationId: string, body: unknown, actor: string) {
  const input = parse(z.object({ amount: money, dueDate: z.string().optional() }).strict(), body);
  const amountMinor = toMinor(input.amount);
  if (amountMinor <= 0) throw new FinanceError("Стоимость счета должна быть больше нуля");
  const dueAt = input.dueDate ? financeDate(input.dueDate) : null;
  return write(async tx => {
    const reg = await tx.mastermindRegistration.findFirst({ where: { id: registrationId, meetingId: id }, include: { invoice: true, user: true, meeting: { include: { group: true } } } });
    if (!reg || reg.cancelled || !reg.meeting.isActive) throw new FinanceError("Выберите участника действующей встречи", 404);
    if (reg.invoice) return reg.invoice;
    return tx.mastermindInvoice.create({ data: { registrationId, amountMinor, dueAt, description: mastermindInvoiceDescription(reg.meeting),
      number: `ММ-${moscowDate().slice(0, 4)}-${randomUUID().slice(0, 8).toUpperCase()}`,
      payerName: reg.user.legalName || [reg.user.firstName, reg.user.lastName].filter(Boolean).join(" "),
      payerInn: reg.user.inn, payerRequisites: reg.user.requisites, createdBy: actor } });
  });
}

export async function recordMastermindPayment(invoiceId: string, body: unknown, actor: string) {
  const input = parse(z.object({ requestId: z.string().uuid(), amount: money,
    kind: z.enum(["payment", "refund"]), date: z.string(), method: z.enum(["transfer", "cash", "card"]),
    note: z.string().trim().max(5000).default("") }).strict(), body);
  const unsigned = toMinor(input.amount);
  if (!unsigned) throw new FinanceError("Сумма должна быть больше нуля");
  const amountMinor = input.kind === "refund" ? -unsigned : unsigned;
  const paidAt = financeDate(input.date);
  if (paidAt > new Date()) throw new FinanceError("Дата оплаты не может быть в будущем");
  return write(async tx => {
    const previous = await tx.mastermindPayment.findUnique({ where: { requestId: input.requestId } });
    if (previous) {
      if (previous.invoiceId !== invoiceId || previous.amountMinor !== amountMinor || previous.method !== input.method ||
          previous.paidAt.getTime() !== paidAt.getTime() || previous.note !== input.note) throw new FinanceError("Повторный запрос содержит другие данные", 409);
      return previous;
    }
    const invoice = await tx.mastermindInvoice.findUnique({ where: { id: invoiceId }, include: { registration: true } });
    if (!invoice || invoice.registration.cancelled) throw new FinanceError("Счет действующего участника не найден", 404);
    const balance = invoice.paidMinor + amountMinor;
    if (balance < 0) throw new FinanceError("Возврат превышает полученную оплату", 409);
    if (balance > invoice.amountMinor) throw new FinanceError("Оплата превышает остаток по счету", 409);
    const payment = await tx.mastermindPayment.create({ data: { invoiceId, requestId: input.requestId, amountMinor, paidAt,
      method: input.method, note: input.note, adminName: actor } });
    await tx.mastermindInvoice.update({ where: { id: invoiceId }, data: { paidMinor: balance } });
    return payment;
  });
}

export function mastermindInvoiceDescription(meeting: { title: string; date: Date; endDate?: Date | null; group: { name: string } }) {
  // У выезда в счёте — весь период, а не только час начала
  const when = meeting.endDate ? formatPeriod(meeting.date, meeting.endDate) : formatMsk(meeting.date);
  return `Участие в мастермайнде «${meeting.title}», группа «${meeting.group.name}», ${when}`;
}
