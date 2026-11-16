import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { denyUnlessAnalytics } from "@/lib/auth";
import { periodFromParams } from "@/lib/analytics-period";
import { buildTables, isDataset, toCsv, type Table } from "@/lib/analytics-export";

/**
 * Выгрузка аналитики файлом за выбранный период.
 * ?format=xlsx — все таблицы листами одной книги; ?format=csv&dataset=… — одна таблица.
 */
export async function GET(req: NextRequest) {
  const denied = await denyUnlessAnalytics();
  if (denied) return denied;

  const sp = req.nextUrl.searchParams;
  const period = periodFromParams(sp);
  if ("error" in period) return NextResponse.json({ error: period.error }, { status: 400 });
  const name = `аналитика_${period.from}_${period.to}`;

  if (sp.get("format") === "csv") {
    const ds = sp.get("dataset");
    if (!isDataset(ds)) return NextResponse.json({ error: "Неизвестная таблица" }, { status: 400 });
    const [t] = await buildTables(period, ds);
    return new NextResponse("﻿" + toCsv(t), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${name}_${t.title}.csv`)}`,
      },
    });
  }

  const book = XLSX.utils.book_new();
  for (const t of await buildTables(period)) XLSX.utils.book_append_sheet(book, sheetOf(t), t.title.slice(0, 31));
  const buf = XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${name}.xlsx`)}`,
    },
  });
}

function sheetOf(t: Table) {
  const ws = XLSX.utils.aoa_to_sheet([t.header, ...t.rows]);
  // Ширина колонок по самому длинному значению — чтобы файл читался сразу
  ws["!cols"] = t.header.map((h, i) => ({
    wch: Math.min(48, Math.max(h.length, ...t.rows.map(r => String(r[i] ?? "").length)) + 2),
  }));
  return ws;
}
