import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import * as XLSX from "xlsx";

export async function GET() {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const users = await prisma.user.findMany({
    include: {
      registrations: { include: { event: true } },
      payments: true,
    },
    orderBy: { createdAt: "desc" },
  });

  const rows = users.map((u) => ({
    "Telegram ID": u.telegramId,
    "Имя": u.firstName,
    "Фамилия": u.lastName || "",
    "Username": u.username ? `@${u.username}` : "",
    "Телефон": u.phone || "",
    "Статус": u.status === "active" ? "Активен" : "Заблокирован",
    "Роль": u.isStaff ? "Сотрудник" : "Резидент",
    "В клубе с": new Date(u.createdAt).toLocaleDateString("ru-RU"),
    "Мероприятий": u.registrations.length,
    "Оплачено": u.registrations.filter((r) => r.status === "paid").length,
    "Платежей": u.payments.length,
  }));

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);

  // Ширина колонок
  ws["!cols"] = [
    { wch: 16 }, { wch: 16 }, { wch: 16 }, { wch: 14 },
    { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 10 }, { wch: 10 },
  ];

  XLSX.utils.book_append_sheet(wb, ws, "Резиденты");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

  return new NextResponse(buf, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="residents_${new Date().toISOString().slice(0, 10)}.xlsx"`,
    },
  });
}
