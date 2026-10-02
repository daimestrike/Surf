import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { financeSession, financeResponseError } from "@/lib/finance/api";
import { financeConnections } from "@/lib/finance/sync";
import { paymentState, moscowDate } from "@/lib/finance/domain";

export const runtime = "nodejs";
export async function GET(request: NextRequest) {
  try {
    const session = await financeSession();
    const q = request.nextUrl.searchParams;
    const userId = q.get("userId") || undefined, filter = q.get("filter") || "open";
    const page = Math.max(1, Math.min(10000, Number(q.get("page")) || 1));
    const transactionPage = Math.floor(Math.max(1, Math.min(10000, Number(q.get("transactionPage")) || 1)));
    const transactionFilter = q.get("transactions") || "all";
    const transactionWhere: Prisma.BankTransactionWhereInput = {
      ...(transactionFilter === "ignored" ? { ignored: true } : transactionFilter === "unmatched" ? { ignored: false, allocations: { none: {} } } : {}),
      ...(userId ? { allocations: { some: { invoice: { userId } } } } : {}),
    };
    const where = { ...(userId ? { userId } : {}),
      ...(filter === "archive" ? { archived: true } : filter === "all" ? {} : { archived: false }),
      ...(filter === "unpaid" ? { status: { in: ["unpaid", "partial"] } } : filter === "paid" ? { status: { in: ["paid", "overpaid"] } } :
        filter === "unlinked" ? { userId: null } : {}) };
    const [invoices, total, amounts, transactions, unmatchedCount, residents, runs, connections, tariffs, transactionTotal] = await Promise.all([
      prisma.invoice.findMany({ where, include: { user: { select: { id: true, firstName: true, lastName: true } },
        allocations: { include: { transaction: true } } }, orderBy: { issuedAt: "desc" }, take: 50, skip: (Math.floor(page) - 1) * 50 }),
      prisma.invoice.count({ where }),
      prisma.invoice.findMany({ where: { ...(userId ? { userId } : {}), archived: false }, select: { amountMinor: true, paidMinor: true, status: true, bankPaidMinor: true, oneCPaidMinor: true, oneCRefundedMinor: true } }),
      prisma.bankTransaction.findMany({ where: transactionWhere,
        include: { allocations: { include: { invoice: { select: { id: true, number: true, oneCNumber: true, userId: true } } } } },
        orderBy: { bookedAt: "desc" }, take: 50, skip: (transactionPage - 1) * 50 }),
      prisma.bankTransaction.count({ where: { ignored: false, allocations: { none: {} } } }),
      prisma.user.findMany({ where: { isStaff: false, isDuplicate: false }, select: { id: true, firstName: true, lastName: true,
        username: true, phone: true, bizField: true, inn: true, tariffId: true }, orderBy: { firstName: "asc" } }),
      prisma.financeSyncRun.findMany({ orderBy: { startedAt: "desc" }, take: 10 }),
      financeConnections(),
      prisma.tariff.findMany({ where: { isActive: true }, select: { id: true, title: true, price: true, months: true } }),
      prisma.bankTransaction.count({ where: transactionWhere }),
    ]);
    return NextResponse.json({ canManage: session.role === "super_admin", invoices: invoices.map(i => ({ ...i,
      ...paymentState(i.amountMinor, i.bankPaidMinor, i.oneCPaidMinor, i.oneCRefundedMinor),
      overdue: !i.archived && i.paidMinor < i.amountMinor && !!i.dueAt && moscowDate(i.dueAt) < moscowDate(),
    })), total, page: Math.floor(page), pages: Math.ceil(total / 50),
      summary: { debtMinor: amounts.reduce((s, i) => s + Math.max(0, i.amountMinor - i.paidMinor), 0),
        paidMinor: amounts.reduce((s, i) => s + i.paidMinor, 0), unpaid: amounts.filter(i => ["unpaid", "partial"].includes(i.status)).length,
        paid: amounts.filter(i => ["paid", "overpaid"].includes(i.status)).length, unmatched: unmatchedCount,
        discrepancies: amounts.filter(i => paymentState(i.amountMinor, i.bankPaidMinor, i.oneCPaidMinor, i.oneCRefundedMinor).discrepancy).length },
      transactions, transactionPage, transactionPages: Math.ceil(transactionTotal / 50), transactionTotal,
      residents, runs, connections, tariffs }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) { return financeResponseError(e); }
}
