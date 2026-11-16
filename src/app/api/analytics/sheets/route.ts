import { NextRequest, NextResponse } from "next/server";
import { periodFromParams } from "@/lib/analytics-period";
import { buildTables, checkExportToken, isDataset, toCsv } from "@/lib/analytics-export";

/**
 * CSV для Google Таблиц: =IMPORTDATA("…/api/analytics/sheets?token=…&dataset=…").
 *
 * Без входа в панель — Google ходит сюда сам, — поэтому доступ только по
 * секретной ссылке. Её выдаёт и отзывает супер-админ в аналитике.
 * Период — как на странице: months=12, или from=…&to=… (to=today — по сегодня).
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  if (!(await checkExportToken(sp.get("token")))) {
    return new NextResponse("Ссылка недействительна: возьмите новую в панели — Аналитика → Google Таблицы\r\n", {
      status: 403, headers: { "Content-Type": "text/csv; charset=utf-8" },
    });
  }
  const ds = sp.get("dataset");
  if (!isDataset(ds)) return new NextResponse("Неизвестная таблица\r\n", { status: 400, headers: { "Content-Type": "text/csv; charset=utf-8" } });
  const period = periodFromParams(sp);
  if ("error" in period) return new NextResponse(`${period.error}\r\n`, { status: 400, headers: { "Content-Type": "text/csv; charset=utf-8" } });

  const [t] = await buildTables(period, ds);
  return new NextResponse(toCsv(t), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      // Кэш у Google свой; наш ответ всегда свежий
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
