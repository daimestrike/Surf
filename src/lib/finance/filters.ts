import type { Prisma } from "@prisma/client";

export function invoiceWhere(userId?: string, filter = "open"): Prisma.InvoiceWhereInput {
  return { ...(userId ? { userId } : {}), ...(filter === "archive" ? { archived: true } : filter === "all" ? {} : { archived: false }),
    ...(filter === "unpaid" ? { status: { in: ["unpaid", "partial"] } } : filter === "paid" ? { status: { in: ["paid", "overpaid"] } } : filter === "unlinked" ? { userId: null } : {}),
  };
}
export function transactionWhere(userId?: string, filter = "all"): Prisma.BankTransactionWhereInput {
  return { ...(filter === "ignored" ? { ignored: true } : filter === "unmatched" ? { ignored: false, allocations: { none: {} } } : {}),
    ...(userId ? { allocations: { some: { invoice: { userId } } } } : {}),
  };
}
