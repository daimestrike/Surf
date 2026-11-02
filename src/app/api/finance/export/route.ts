import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { financeSession, financeResponseError } from "@/lib/finance/api";
import { FinanceError, paymentState } from "@/lib/finance/domain";
import { invoiceWhere, transactionWhere } from "@/lib/finance/filters";
import { financialWorkbook, type FinancialSheet } from "@/lib/financial-export";

const bodySchema = z.object({
  kind: z.enum(["invoices", "transactions"]), userId: z.string().max(200).optional(),
  filter: z.enum(["open", "unpaid", "paid", "archive", "unlinked", "all"]).default("open"),
  transactions: z.enum(["all", "unmatched", "ignored"]).default("all"),
  ids: z.array(z.string().min(1).max(200)).min(1).max(10000).optional(),
}).strict();
const date = (d: Date | null) => d ? d.toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" }) : "";
const statuses: Record<string, string> = { unpaid: "Не оплачен", partial: "Частично", paid: "Оплачен", overpaid: "Переплата" };

export async function POST(req: NextRequest) {
  try {
    await financeSession();
    const raw = await req.text();
    if (raw.length > 2_100_000) throw new FinanceError("Слишком много выбранных записей", 413);
    const body = bodySchema.safeParse(JSON.parse(raw));
    if (!body.success) throw new FinanceError("Некорректные параметры выгрузки");
    const b = body.data, selected = b.ids ? { id: { in: [...new Set(b.ids)] } } : {};
    let sheet: FinancialSheet;
    if (b.kind === "invoices") {
      const invoices = await prisma.invoice.findMany({ where: { ...invoiceWhere(b.userId, b.filter), ...selected }, include: { user: { select: { firstName: true, lastName: true } } }, orderBy: { issuedAt: "desc" }, take: 50001 });
      sheet = {
        title: "Счета и оплаты", note: `${b.ids ? "Выбранные записи" : "Весь отфильтрованный список"} · ${invoices.length} строк. Банк и 1С подтверждают одни оплаты и не складываются.`,
        columns: ["Номер", "Дата счёта по МСК", "Срок оплаты по МСК", "Плательщик", "ИНН", "Назначение", "Выставлено, ₽", "Оплачено, ₽", "Долг, ₽", "Банк, ₽", "1С, ₽", "Возврат, ₽", "Статус", "Архив"],
        rows: invoices.map(i => {
          const state = paymentState(i.amountMinor, i.bankPaidMinor, i.oneCPaidMinor, i.oneCRefundedMinor);
          return [i.oneCNumber || i.number, date(i.issuedAt), date(i.dueAt), i.user ? `${i.user.firstName} ${i.user.lastName ?? ""}`.trim() : i.payerName, i.payerInn, i.description, i.amountMinor / 100, state.paidMinor / 100, state.debtMinor / 100, i.bankPaidMinor / 100, i.oneCPaidMinor === null ? null : i.oneCPaidMinor / 100, i.oneCRefundedMinor / 100, statuses[state.status], i.archived ? "Да" : "Нет"];
        }), amounts: [6, 7, 8, 9, 10, 11],
      };
    } else {
      const transactions = await prisma.bankTransaction.findMany({ where: { ...transactionWhere(b.userId, b.transactions), ...selected }, include: { allocations: { include: { invoice: { select: { number: true, oneCNumber: true } } } } }, orderBy: { bookedAt: "desc" }, take: 50001 });
      sheet = {
        title: "Банковские поступления", note: `${b.ids ? "Выбранные записи" : "Весь отфильтрованный список"} · ${transactions.length} строк`,
        columns: ["Дата по МСК", "Плательщик", "ИНН", "Счёт банка", "Внешний ID", "Назначение", "Поступило, ₽", "Распределено, ₽", "Не распределено, ₽", "Привязанные счета", "Не относится к резидентам"],
        rows: transactions.map(t => {
          const allocated = t.allocations.reduce((n, a) => n + a.amountMinor, 0);
          return [date(t.bookedAt), t.payerName, t.payerInn, t.accountNumber, t.externalId, t.purpose, t.amountMinor / 100, allocated / 100, (t.amountMinor - allocated) / 100, t.allocations.map(a => a.invoice.oneCNumber || a.invoice.number).join(", "), t.ignored ? "Да" : "Нет"];
        }), amounts: [6, 7, 8],
      };
    }
    if (sheet.rows.length > 50000) throw new FinanceError("В списке больше 50 000 записей — уточните фильтр", 413);
    if (!sheet.rows.length) throw new FinanceError("Нет записей для выгрузки");
    return new NextResponse(new Uint8Array(financialWorkbook(sheet)), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${b.kind}.xlsx"`, "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof SyntaxError) return NextResponse.json({ error: "Некорректный JSON" }, { status: 400 });
    return financeResponseError(error);
  }
}
