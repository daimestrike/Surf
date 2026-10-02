import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { extendedUntil } from "../membership";
import { createInvoiceSchema, FinanceError, financeDate, moscowDate, paymentState, purposeReferences, toMinor,
  transactionSchema, oneCSnapshotSchema, type IncomingTransaction, type OneCSnapshot } from "./domain";
import { audit, ensureConnections, financeWrite } from "./db";

export async function refreshInvoice(tx: Prisma.TransactionClient, id: string) {
  const invoice = await tx.invoice.findUniqueOrThrow({ where: { id } });
  const sum = await tx.invoiceAllocation.aggregate({ where: { invoiceId: id }, _sum: { amountMinor: true } });
  const bankPaidMinor = sum._sum.amountMinor ?? 0;
  const { paidMinor, status, discrepancy } = paymentState(invoice.amountMinor, bankPaidMinor, invoice.oneCPaidMinor, invoice.oneCRefundedMinor);
  let updated = await tx.invoice.update({ where: { id }, data: { bankPaidMinor, paidMinor, status } });
  // A disputed accounting snapshot and an archive require a manager's review.
  if (invoice.userId && invoice.autoExtendMembership && invoice.membershipMonths > 0 && !invoice.archived &&
      !invoice.membershipAppliedAt && !discrepancy && invoice.amountMinor > 0 && paidMinor >= invoice.amountMinor) {
    const user = await tx.user.findUniqueOrThrow({ where: { id: invoice.userId } });
    const until = extendedUntil(user.paidUntil, invoice.membershipMonths);
    await tx.user.update({ where: { id: user.id }, data: { paidUntil: until, ...(invoice.tariffId ? { tariffId: invoice.tariffId } : {}) } });
    await tx.membershipLog.create({ data: { userId: user.id, from: user.paidUntil, until, months: invoice.membershipMonths,
      amount: Math.round(invoice.amountMinor / 100), tariffId: invoice.tariffId, source: "finance", note: `Полная оплата счета ${invoice.oneCNumber || invoice.number}` } });
    updated = await tx.invoice.update({ where: { id }, data: { membershipAppliedAt: new Date() } });
    await audit(tx, id, "membership_extended", "integration", { from: user.paidUntil, until, months: invoice.membershipMonths });
  }
  return updated;
}

export async function createInvoice(body: unknown, actor: string) {
  const parsed = createInvoiceSchema.safeParse(body);
  if (!parsed.success) throw new FinanceError(parsed.error.issues[0]?.message || "Проверьте данные счета");
  const input = parsed.data, amountMinor = toMinor(input.amount);
  if (amountMinor <= 0) throw new FinanceError("Сумма счета должна быть больше нуля");
  await ensureConnections();
  return financeWrite(async tx => {
    const user = await tx.user.findUnique({ where: { id: input.userId } });
    if (!user || user.isStaff || user.isDuplicate) throw new FinanceError("Выберите карточку резидента", 404);
    if (input.tariffId && !await tx.tariff.findUnique({ where: { id: input.tariffId } })) throw new FinanceError("Тариф не найден");
    const number = `КВ-${moscowDate().slice(0, 4)}-${randomUUID().slice(0, 8).toUpperCase()}`;
    const invoice = await tx.invoice.create({ data: { number, userId: user.id, description: input.description, amountMinor,
      dueAt: input.dueDate ? financeDate(input.dueDate) : null,
      payerName: user.legalName || [user.firstName, user.lastName].filter(Boolean).join(" "),
      payerInn: user.inn?.trim() || null, payerRequisites: user.requisites, tariffId: input.tariffId || null,
      membershipMonths: input.membershipMonths, autoExtendMembership: input.autoExtendMembership, createdBy: actor } });
    await audit(tx, invoice.id, "invoice_created", actor, { number, amountMinor, userId: user.id, autoExtendMembership: input.autoExtendMembership });
    return invoice;
  });
}

async function updateLegacyPayment(tx: Prisma.TransactionClient, transactionId: string) {
  const transaction = await tx.bankTransaction.findUniqueOrThrow({ where: { id: transactionId }, include: { allocations: { include: { invoice: true } } } });
  const externalId = `alfa-business:${transaction.accountNumber}:${transaction.externalId}`;
  const allocations = transaction.allocations;
  const userIds = new Set(allocations.map(a => a.invoice.userId).filter(Boolean));
  if (userIds.size > 1) throw new FinanceError("Одно поступление распределяется только на счета одного резидента", 409);
  const userId = [...userIds][0];
  if (!userId) {
    await tx.payment.updateMany({ where: { externalId }, data: { status: "pending", amount: 0 } });
    return;
  }
  const amount = allocations.reduce((sum, a) => sum + a.amountMinor, 0) / 100;
  await tx.payment.upsert({ where: { externalId }, create: { externalId, provider: "alfa_business", userId, amount, status: "success", createdAt: transaction.bookedAt },
    update: { userId, amount, status: "success" } });
}

async function allocate(tx: Prisma.TransactionClient, transactionId: string, invoiceId: string, amountMinor: number, actor: string) {
  const transaction = await tx.bankTransaction.findUnique({ where: { id: transactionId }, include: { allocations: { include: { invoice: true } } } });
  const invoice = await tx.invoice.findUnique({ where: { id: invoiceId } });
  if (!transaction || !invoice) throw new FinanceError("Счет или поступление не найдено", 404);
  if (!invoice.userId) throw new FinanceError("Сначала привяжите счет к резиденту", 409);
  if (invoice.archived) throw new FinanceError("Счет в архиве. Проверьте состояние в 1С перед привязкой оплаты.", 409);
  if (transaction.ignored) throw new FinanceError("Снимите отметку «Не относится к резидентам»", 409);
  const others = transaction.allocations.filter(a => a.invoiceId !== invoiceId);
  if (others.some(a => a.invoice.userId !== invoice.userId)) throw new FinanceError("Поступление уже связано с другим резидентом", 409);
  const available = transaction.amountMinor - others.reduce((sum, a) => sum + a.amountMinor, 0);
  if (!Number.isInteger(amountMinor) || amountMinor <= 0 || amountMinor > available) throw new FinanceError("Сумма привязки должна быть положительной и не превышать остаток поступления", 409);
  await tx.invoiceAllocation.upsert({ where: { invoiceId_transactionId: { invoiceId, transactionId } },
    create: { invoiceId, transactionId, amountMinor, matchedBy: actor }, update: { amountMinor, matchedBy: actor } });
  await tx.bankTransaction.update({ where: { id: transactionId }, data: { matchNote: null } });
  await updateLegacyPayment(tx, transactionId);
  const updated = await refreshInvoice(tx, invoiceId);
  await audit(tx, invoiceId, "payment_matched", actor, { transactionId, amountMinor });
  return updated;
}

export async function allocateTransaction(transactionId: string, invoiceId: string, amountMinor: number, actor: string) {
  await ensureConnections();
  return financeWrite(tx => allocate(tx, transactionId, invoiceId, amountMinor, actor));
}

export async function removeAllocation(transactionId: string, invoiceId: string, actor: string) {
  return financeWrite(async tx => {
    const ref = await tx.invoiceAllocation.findUnique({ where: { invoiceId_transactionId: { invoiceId, transactionId } } });
    if (!ref) throw new FinanceError("Привязка не найдена", 404);
    await tx.invoiceAllocation.delete({ where: { id: ref.id } });
    await updateLegacyPayment(tx, transactionId);
    const invoice = await refreshInvoice(tx, invoiceId);
    await audit(tx, invoiceId, "payment_unmatched", actor, { transactionId, amountMinor: ref.amountMinor, membershipAlreadyApplied: !!invoice.membershipAppliedAt });
    return invoice;
  });
}

async function autoMatch(tx: Prisma.TransactionClient, transactionId: string): Promise<boolean> {
  const transaction = await tx.bankTransaction.findUniqueOrThrow({ where: { id: transactionId }, include: { allocations: true } });
  if (transaction.ignored || transaction.allocations.length) return false;
  const invoices = await tx.invoice.findMany({ where: { archived: false, userId: { not: null } } });
  const markers = [...transaction.purpose.matchAll(/WBSURF:([a-zA-Z0-9_-]+)/g)].map(m => m[1]);
  const byMarker = invoices.filter(i => markers.includes(i.id) || purposeReferences(transaction.purpose, [i.number]).length > 0);
  const byOneC = invoices.filter(i => i.oneCNumber && transaction.payerInn && i.payerInn === transaction.payerInn &&
    /сч[её]т/iu.test(transaction.purpose) && purposeReferences(transaction.purpose, [i.oneCNumber]).length > 0);
  const candidates = [...new Map([...byMarker, ...byOneC].map(i => [i.id, i])).values()];
  if (candidates.length === 1) {
    await allocate(tx, transactionId, candidates[0].id, transaction.amountMinor, "auto:invoice_reference");
    return true;
  }
  await tx.bankTransaction.update({ where: { id: transactionId }, data: {
    matchNote: candidates.length > 1 ? "В назначении несколько счетов — распределите вручную" : "Нет однозначного номера счета в назначении — выберите счет вручную",
  } });
  return false;
}

export async function importBankDay(rows: IncomingTransaction[]) {
  const validated = rows.map(r => transactionSchema.parse(r));
  return financeWrite(async tx => {
    let matched = 0;
    for (const row of validated) {
      const { bookedAt, ...rest } = row;
      const key = { accountNumber: row.accountNumber, externalId: row.externalId };
      const previous = await tx.bankTransaction.findUnique({ where: { accountNumber_externalId: key } });
      if (previous && (previous.amountMinor !== row.amountMinor || previous.payerInn !== row.payerInn || previous.purpose !== row.purpose)) {
        // Never silently reinterpret already matched bank evidence.
        throw new FinanceError(`Банк изменил операцию ${row.externalId}. Нужна ручная сверка.`, 409);
      }
      const transaction = previous ?? await tx.bankTransaction.create({ data: { ...rest, bookedAt: financeDate(bookedAt) } });
      if (await autoMatch(tx, transaction.id)) matched++;
    }
    return { processed: rows.length, matched };
  });
}

export async function rematchTransactions() {
  return financeWrite(async tx => {
    let matched = 0;
    const transactions = await tx.bankTransaction.findMany({ where: { ignored: false, allocations: { none: {} } } });
    for (const transaction of transactions) if (await autoMatch(tx, transaction.id)) matched++;
    return matched;
  });
}

export async function importOneCSnapshots(rows: OneCSnapshot[]) {
  const snapshots = rows.map(r => oneCSnapshotSchema.parse(r));
  // Validation and application are atomic: incomplete reads cannot zero payments.
  return financeWrite(async tx => {
    let matched = 0;
    for (const row of snapshots) {
      let invoice = await tx.invoice.findUnique({ where: { oneCId: row.id } });
      if (!invoice && row.localId) {
        invoice = await tx.invoice.findUnique({ where: { id: row.localId } });
        if (invoice?.oneCId && invoice.oneCId !== row.id) throw new FinanceError("Один локальный счет связан с двумя документами 1С", 409);
        if (invoice?.payerInn && row.payerInn && invoice.payerInn !== row.payerInn) throw new FinanceError("ИНН счета 1С отличается от ИНН локального счета. Проверьте сопоставление документов.", 409);
      }
      if (!invoice) {
        const users = row.payerInn ? await tx.user.findMany({ where: { inn: row.payerInn, isStaff: false, isDuplicate: false }, select: { id: true } }) : [];
        invoice = await tx.invoice.create({ data: { number: `1С-${row.id}`, oneCId: row.id, userId: users.length === 1 ? users[0].id : null,
          description: row.description || `Счет № ${row.number}`, amountMinor: row.amountMinor,
          payerName: row.payerName, payerInn: row.payerInn, createdBy: "1c" } });
      }
      const changed = invoice.amountMinor !== row.amountMinor || invoice.oneCPaidMinor !== row.paidMinor || invoice.oneCRefundedMinor !== row.refundMinor || invoice.archived !== row.archived;
      await tx.invoice.update({ where: { id: invoice.id }, data: {
        oneCId: row.id, oneCNumber: row.number, amountMinor: row.amountMinor, oneCPaidMinor: row.paidMinor,
        oneCRefundedMinor: row.refundMinor,
        issuedAt: financeDate(row.issuedAt), ...(row.dueKnown ? { dueAt: row.dueAt ? financeDate(row.dueAt) : null } : {}),
        archived: row.archived, archiveReason: row.archiveReason, oneCSyncedAt: new Date(), oneCUpdatedAt: new Date(),
        oneCExportedAt: invoice.oneCExportedAt || new Date(), syncError: null,
      } });
      await refreshInvoice(tx, invoice.id);
      if (changed) await audit(tx, invoice.id, "onec_updated", "1c", { amountMinor: row.amountMinor, paidMinor: row.paidMinor, refundMinor: row.refundMinor, archived: row.archived, archiveReason: row.archiveReason });
      if (invoice.userId) matched++;
    }
    return { processed: rows.length, matched };
  });
}

export async function linkInvoiceUser(id: string, userId: string, actor: string) {
  return financeWrite(async tx => {
    const invoice = await tx.invoice.findUnique({ where: { id }, include: { allocations: true } });
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!invoice || !user || user.isStaff || user.isDuplicate) throw new FinanceError("Счет или резидент не найден", 404);
    if (invoice.userId && invoice.userId !== userId && (invoice.allocations.length || invoice.membershipAppliedAt)) throw new FinanceError("Счет с привязанными платежами нельзя переносить на другого резидента", 409);
    await tx.invoice.update({ where: { id }, data: { userId } });
    await audit(tx, id, "resident_linked", actor, { from: invoice.userId, userId });
    return refreshInvoice(tx, id);
  });
}
