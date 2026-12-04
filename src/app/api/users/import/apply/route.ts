import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { makeInviteCode } from "@/lib/invite";
import type { ParsedPerson } from "@/lib/import-parse";
import { parseBirthday } from "@/lib/birthday";

/**
 * Запись подтверждённого плана.
 *
 * Сюда приходит уже просмотренный менеджером список: у каждой строки решение
 * «завести», «дополнить» или «пропустить». Ничего не додумываем — что человек
 * подтвердил, то и делаем.
 */
type Action = "create" | "update" | "skip";
interface Item { action: Action; matchId?: string; person: ParsedPerson }

/** Пустое значение из файла не должно затирать заполненное в карточке */
const fill = (value: string | null | undefined, current: string | null) =>
  value && !current ? { value } : null;

export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const items: Item[] = Array.isArray(body.items) ? body.items : [];
  if (items.length === 0) return NextResponse.json({ error: "Нечего импортировать" }, { status: 400 });

  let created = 0, updated = 0, skipped = 0;
  const errors: string[] = [];

  for (const item of items) {
    const p = item.person;
    if (!p?.firstName || item.action === "skip") { skipped++; continue; }

    try {
      if (item.action === "update" && item.matchId) {
        const current = await prisma.user.findUnique({ where: { id: item.matchId } });
        if (!current) { errors.push(`${p.firstName}: карточка уже удалена`); skipped++; continue; }

        const data: Record<string, unknown> = {};
        const last = fill(p.lastName, current.lastName); if (last) data.lastName = last.value;
        const user = fill(p.username, current.username); if (user) data.username = user.value;
        const field = fill(p.bizField, current.bizField); if (field) data.bizField = field.value;
        const bizDesc = fill(p.bizDescription, current.bizDescription); if (bizDesc) data.bizDescription = bizDesc.value;
        const about = fill(p.about, current.about); if (about) data.about = about.value;
        const note = fill(p.internalNote, current.internalNote); if (note) data.internalNote = note.value;
        const mm = fill(p.mmGroup, current.mmGroup); if (mm) data.mmGroup = mm.value;
        const bday = fill(p.birthday ? parseBirthday(p.birthday) : null, current.birthday); if (bday) data.birthday = bday.value;
        if (p.phoneDigits && !current.phoneDigits) { data.phone = p.phone; data.phoneDigits = p.phoneDigits; }
        // Telegram ID человек подтверждает сам — из файла ставим только в пустое
        if (p.telegramId && !current.telegramId) { data.telegramId = p.telegramId; data.inviteCode = null; }

        if (Object.keys(data).length === 0) { skipped++; continue; }
        await prisma.user.update({ where: { id: item.matchId }, data });
        updated++;
        continue;
      }

      await prisma.user.create({
        data: {
          firstName: p.firstName,
          lastName: p.lastName,
          phone: p.phone,
          phoneDigits: p.phoneDigits,
          username: p.username,
          telegramId: p.telegramId,
          bizField: p.bizField,
          bizDescription: p.bizDescription,
          about: p.about,
          internalNote: p.internalNote,
          mmGroup: p.mmGroup,
          // Из клиента приходит уже разобранное — но проверяем ещё раз, это внешние данные
          birthday: p.birthday ? parseBirthday(p.birthday) : null,
          status: "active",
          source: "excel",
          // Без Telegram ID человек ещё не в боте: заводим карточку-приглашение
          ...(p.telegramId ? {} : { inviteCode: makeInviteCode(), invitedAt: new Date() }),
        },
      });
      created++;
    } catch (e) {
      errors.push(`${p.firstName} ${p.lastName ?? ""}: ${(e as Error).message}`);
      skipped++;
    }
  }

  return NextResponse.json({ created, updated, skipped, errors });
}
