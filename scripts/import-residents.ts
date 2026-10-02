/**
 * Заведение резидентов из подготовленной выгрузки.
 *
 * Повторяет логику импорта из панели (/api/users/import), но дополнительно
 * переносит заметки: направление бизнеса и описание резидента. Панель их не
 * принимает, а терять такую информацию жалко.
 *
 * Telegram ID в выгрузках не бывает и узнать его нельзя, поэтому каждая карточка
 * получает персональный код приглашения — резидент подтвердит себя сам по ссылке
 * или по номеру телефона.
 *
 * Запуск:
 *   npx tsx scripts/import-residents.ts <файл.xlsx>            — только показать, что будет
 *   npx tsx scripts/import-residents.ts <файл.xlsx> --apply    — записать в базу
 */
import { PrismaClient } from "@prisma/client";
import * as XLSX from "xlsx";
import { makeInviteCode, phoneDigits } from "../src/lib/invite";
import { normalizeUsername, emptyToNull } from "../src/lib/user-input";

const prisma = new PrismaClient();

interface Row {
  "Имя": string;
  "Фамилия": string;
  "Username": string;
  "Телефон": string;
  "Заметки": string;
}

const S = (v: unknown) => String(v ?? "").trim();

async function main() {
  const file = process.argv[2];
  const apply = process.argv.includes("--apply");
  if (!file) {
    console.error("Нужен файл: npx tsx scripts/import-residents.ts <файл.xlsx> [--apply]");
    process.exit(1);
  }

  const wb = XLSX.readFile(file);
  const rows = XLSX.utils.sheet_to_json<Row>(wb.Sheets[wb.SheetNames[0]], { defval: "" });

  let created = 0, updated = 0, skipped = 0;
  const problems: string[] = [];
  // Дубли внутри самой выгрузки: один и тот же человек встречается в двух группах
  const seen = new Set<string>();

  for (const [i, row] of rows.entries()) {
    const line = i + 2;
    const firstName = S(row["Имя"]);
    if (!firstName) { skipped++; problems.push(`Строка ${line}: нет имени`); continue; }

    const lastName = emptyToNull(S(row["Фамилия"]));
    const username = normalizeUsername(S(row["Username"]));
    const phone = emptyToNull(S(row["Телефон"]));
    const digits = phoneDigits(phone);
    const notes = emptyToNull(S(row["Заметки"]));

    const key = digits || username || `${firstName} ${lastName ?? ""}`;
    if (seen.has(key)) {
      skipped++;
      problems.push(`Строка ${line} (${firstName} ${lastName ?? ""}): повтор внутри файла — пропущена`);
      continue;
    }
    seen.add(key);

    try {
      // Ищем по телефону, затем по @username: у части резидентов телефона нет,
      // и без второй проверки повторный запуск завёл бы им вторую карточку
      const existing =
        (digits ? await prisma.user.findFirst({ where: { phoneDigits: digits } }) : null) ??
        (username ? await prisma.user.findFirst({ where: { username } }) : null);

      if (existing) {
        if (apply) {
          await prisma.user.update({
            where: { id: existing.id },
            data: {
              firstName,
              // Пустые ячейки не затирают то, что уже есть в базе
              ...(lastName ? { lastName } : {}),
              ...(username ? { username } : {}),
              ...(phone ? { phone, phoneDigits: digits } : {}),
              ...(notes ? { notes } : {}),
            },
          });
        }
        updated++;
      } else {
        if (apply) {
          await prisma.user.create({
            data: {
              firstName, lastName, username, phone, phoneDigits: digits, notes,
              status: "active", source: "excel",
              inviteCode: makeInviteCode(), invitedAt: new Date(),
            },
          });
        }
        created++;
      }
    } catch (e) {
      skipped++;
      problems.push(`Строка ${line} (${firstName}): ${(e as Error).message}`);
    }
  }

  console.log(apply ? "── Записано ──" : "── Предпросмотр (в базу ничего не пишется) ──");
  console.log(`  заведено новых: ${created}`);
  console.log(`  обновлено существующих: ${updated}`);
  console.log(`  пропущено: ${skipped}`);
  if (problems.length) {
    console.log("\nПропуски и причины:");
    for (const p of problems) console.log("  ·", p);
  }

  const total = await prisma.user.count();
  const pending = await prisma.user.count({ where: { telegramId: null } });
  console.log(`\nВ базе всего резидентов: ${total}, из них ждут подтверждения: ${pending}`);
}

main()
  .catch((e) => { console.error("Импорт не удался:", e); process.exit(1); })
  .finally(() => prisma.$disconnect());
