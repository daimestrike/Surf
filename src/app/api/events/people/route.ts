import { NextRequest, NextResponse } from "next/server";
import { denyUnlessSection } from "@/lib/auth";
import { periodFromParams } from "@/lib/analytics-period";
import { loadPeopleEvents, peopleEventsWorkbook, summaryOnly } from "@/lib/analytics/people-events";

/**
 * Кто на что ходит. ?months=N или ?from=&to= — период, как в аналитике;
 * ?userId= — один резидент (карточка); ?format=xlsx — файл «По людям» +
 * «Все посещения» без телефонов и ников, чтобы отдать ИИ на разбор.
 * ?all=1 — без ограничения периода (вся история, включая перенесённую из таблицы)
 */
export async function GET(req: NextRequest) {
  const denied = await denyUnlessSection("events");
  if (denied) return denied;
  const sp = req.nextUrl.searchParams;
  const userId = sp.get("userId") || undefined;
  let since: Date, until: Date;
  if (sp.get("all") === "1") {
    since = new Date("2020-01-01T00:00:00+03:00");
    until = new Date();
  } else {
    const period = periodFromParams(sp);
    if ("error" in period) return NextResponse.json({ error: period.error }, { status: 400 });
    since = period.since; until = period.until;
  }
  const report = await loadPeopleEvents({ since, until, userId });

  if (sp.get("format") === "xlsx") {
    const who = userId ? (report.people[0]?.name ?? "резидент").replace(/[^а-яёa-z0-9]+/gi, "_") : "все";
    const name = `мероприятия_по_людям_${who}_${report.from}_${report.to}.xlsx`;
    return new NextResponse(Buffer.from(peopleEventsWorkbook(report)), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="people.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Cache-Control": "no-store",
      },
    });
  }
  // Для экрана: одному резиденту — с историей, всем — только сводка
  return NextResponse.json(userId ? report : summaryOnly(report), { headers: { "Cache-Control": "no-store" } });
}
