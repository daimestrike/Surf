/**
 * Анкеты резидентов для умного подбора пар в Quantum Coffee.
 *
 * Берём из выгрузки четыре колонки: направление бизнеса, описание бизнеса,
 * рассказ о резиденте и внутренний комментарий. Первые три — открытые, их можно
 * показывать другим резидентам. Четвёртая видна только менеджеру и в тексты
 * знакомств не попадает.
 *
 * Резидента ищем по имени: Telegram ID в этой выгрузке нет.
 *
 * Запуск:
 *   npx tsx scripts/import-profiles.ts <файл.xlsx>           — показать, что будет
 *   npx tsx scripts/import-profiles.ts <файл.xlsx> --apply   — записать
 */
import { PrismaClient } from "@prisma/client";
import * as XLSX from "xlsx";

const prisma = new PrismaClient();
const SHEET = "Информация о резидентах новая ";

const S = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ");

/** Ключ для сверки имён: без регистра, ё=е, порядок слов не важен */
function nameKey(full: string): string {
  return full.toLowerCase().replace(/ё/g, "е").split(" ").filter(Boolean).sort().join(" ");
}

/** Расстояние Левенштейна — для опечаток вроде «Миракян» / «Мирокян» */
function distance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/**
 * Ищем резидента по имени с допуском на одну-две опечатки.
 *
 * В выгрузках одного и того же человека пишут по-разному («Миракян» и
 * «Мирокян»), и точное совпадение такие анкеты теряло. Совпадение принимаем,
 * только если кандидат ровно один: угадывать между двумя людьми нельзя.
 */
function findClose<T extends { key: string }>(target: string, all: T[]): { hit: T; dist: number } | null {
  const limit = target.length > 14 ? 2 : 1;
  const near = all
    .map(c => ({ hit: c, dist: distance(target, c.key) }))
    .filter(c => c.dist > 0 && c.dist <= limit);

  if (near.length !== 1) return null;
  return near[0];
}

async function main() {
  const file = process.argv[2];
  const apply = process.argv.includes("--apply");
  if (!file) {
    console.error("Нужен файл: npx tsx scripts/import-profiles.ts <файл.xlsx> [--apply]");
    process.exit(1);
  }

  const wb = XLSX.readFile(file);
  const sheet = wb.Sheets[SHEET] ?? wb.Sheets[wb.SheetNames.find(n => /информац/i.test(n)) ?? wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<Record<string, string>>(sheet, { defval: "" });

  const users = await prisma.user.findMany();
  const byName = new Map<string, typeof users>();
  for (const u of users) {
    const key = nameKey(`${u.firstName} ${u.lastName ?? ""}`);
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key)!.push(u);
  }

  let filled = 0, empty = 0, notFound = 0, ambiguous = 0;
  const missing: string[] = [];
  const fuzzy: string[] = [];

  for (const row of rows) {
    const name = S(row["__EMPTY"]);
    if (!name) continue;

    const bizField = S(row["Направление бизнеса"]);
    const bizDescription = S(row["Описание бизнеса"]);
    const about = S(row["Описание резидента"]);
    const internalNote = S(row["Комментарии от Артура"]);

    // Пустая строка в выгрузке не должна затирать то, что уже есть
    if (!bizField && !bizDescription && !about && !internalNote) { empty++; continue; }

    const key = nameKey(name);
    let found = byName.get(key) ?? [];

    // Точного совпадения нет — пробуем с допуском на опечатку
    if (found.length === 0) {
      const close = findClose(key, [...byName.keys()].map(k => ({ key: k })));
      if (close) {
        found = byName.get(close.hit.key) ?? [];
        const u = found[0];
        fuzzy.push(`${name} → ${u.firstName} ${u.lastName ?? ""} (различий: ${close.dist})`);
      }
    }

    if (found.length === 0) { notFound++; missing.push(name); continue; }
    if (found.length > 1) { ambiguous++; missing.push(`${name} — несколько карточек`); continue; }

    if (apply) {
      await prisma.user.update({
        where: { id: found[0].id },
        data: {
          ...(bizField ? { bizField } : {}),
          ...(bizDescription ? { bizDescription } : {}),
          ...(about ? { about } : {}),
          ...(internalNote ? { internalNote } : {}),
        },
      });
    }
    filled++;
  }

  console.log(apply ? "── Записано ──" : "── Предпросмотр ──");
  console.log(`  анкет заполнено: ${filled}`);
  console.log(`  строк без данных: ${empty}`);
  console.log(`  не нашлось резидента: ${notFound}`);
  if (ambiguous) console.log(`  неоднозначных имён: ${ambiguous}`);
  if (fuzzy.length) {
    console.log("\nСклеено с допуском на опечатку — проверьте:");
    for (const f of fuzzy) console.log("  ·", f);
  }
  if (missing.length) {
    console.log("\nНе сопоставлены:");
    for (const m of missing.slice(0, 25)) console.log("  ·", m);
    if (missing.length > 25) console.log(`  … и ещё ${missing.length - 25}`);
  }

  const withProfile = await prisma.user.count({ where: { bizField: { not: null } } });
  const withNote = await prisma.user.count({ where: { internalNote: { not: null } } });
  console.log(`\nВ базе анкет: ${withProfile}, из них с внутренней пометкой: ${withNote}`);
}

main()
  .catch(e => { console.error("Импорт не удался:", e); process.exit(1); })
  .finally(() => prisma.$disconnect());
