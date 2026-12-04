/**
 * Демо-данные для рекламных скриншотов панели.
 * Только выдуманные люди, телефоны и компании — настоящих резидентов здесь нет.
 *
 * Запуск по копии базы, НИКОГДА не по рабочей:
 *   DATABASE_URL=file:/abs/path/demo.db npx tsx scripts/demo-seed.ts
 */
import { PrismaClient } from "@prisma/client";

if (!process.env.DATABASE_URL?.includes("demo")) {
  throw new Error("demo-seed пишет только в базу с «demo» в пути");
}
const prisma = new PrismaClient();

const DAY = 86_400_000;
const now = new Date();
const at = (days: number, h = 10, m = 0) => {
  const d = new Date(now.getTime() + days * DAY);
  d.setHours(h, m, 0, 0);
  return d;
};
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];

const PEOPLE: [string, string, string][] = [
  ["Михаил", "Орлов", "Девелопмент жилой недвижимости"],
  ["Ольга", "Ветрова", "Сеть кофеен, франчайзинг"],
  ["Дмитрий", "Лаптев", "Производство металлоконструкций"],
  ["Елена", "Гордеева", "Клиника эстетической медицины"],
  ["Сергей", "Мальцев", "Логистика и складской комплекс"],
  ["Анастасия", "Белова", "Digital-агентство, performance-маркетинг"],
  ["Артём", "Зуев", "IT-аутсорсинг, разработка CRM"],
  ["Наталья", "Комарова", "Юридическая компания, корпоративное право"],
  ["Игорь", "Фомин", "Строительство загородных домов"],
  ["Виктория", "Ершова", "Ресторанный холдинг"],
  ["Павел", "Тихонов", "Агрохолдинг, переработка зерна"],
  ["Ксения", "Лебедева", "Студия интерьерного дизайна"],
  ["Роман", "Савельев", "Автосалоны и сервис"],
  ["Марина", "Никитина", "Бухгалтерский аутсорсинг"],
  ["Андрей", "Шубин", "Производство мебели на заказ"],
  ["Юлия", "Кравец", "Сеть салонов красоты"],
  ["Константин", "Голубев", "Инвестиции в коммерческую недвижимость"],
  ["Татьяна", "Миронова", "Частная школа и детские лагеря"],
  ["Евгений", "Соловьёв", "Солнечная энергетика"],
  ["Алина", "Захарова", "Бренд одежды, маркетплейсы"],
  ["Владимир", "Корнилов", "Дорожное строительство"],
  ["Светлана", "Ильина", "HR-агентство, подбор топ-менеджеров"],
  ["Максим", "Носов", "Производство упаковки"],
  ["Дарья", "Фролова", "Гостиничный бизнес"],
  ["Николай", "Медведев", "Оптовая торговля стройматериалами"],
  ["Екатерина", "Субботина", "Медицинский центр"],
  ["Алексей", "Пономарёв", "Охранное агентство"],
  ["Ирина", "Королёва", "Event-агентство"],
  ["Георгий", "Абрамов", "Винодельня и агротуризм"],
  ["Полина", "Яковлева", "EdTech, онлайн-курсы"],
  ["Олег", "Быстров", "Клининговая компания"],
  ["Вера", "Данилова", "Фитнес-клубы"],
  ["Станислав", "Гуров", "Производство пищевых добавок"],
  ["Людмила", "Карпова", "Агентство недвижимости"],
  ["Тимур", "Ахмедов", "Сеть автомоек"],
  ["Анна", "Руденко", "Ювелирная мастерская"],
  ["Кирилл", "Сафонов", "Финтех, платёжные решения"],
  ["Маргарита", "Власова", "PR-агентство"],
  ["Василий", "Ефремов", "Тепличный комплекс"],
  ["Оксана", "Гаврилова", "Языковая школа"],
  ["Григорий", "Титов", "Кровельные материалы"],
  ["Лариса", "Осипова", "Сеть аптек"],
];
const LEADS: [string, string, string, string][] = [
  ["Артур", "Климов", "Производство окон ПВХ", "new"],
  ["Евгения", "Попова", "Салон свадебных платьев", "new"],
  ["Денис", "Чернов", "Логистика, грузоперевозки", "new"],
  ["Ульяна", "Маркова", "Кондитерская фабрика", "new"],
  ["Борис", "Лукин", "Строительная экспертиза", "contacted"],
  ["Карина", "Ткаченко", "Сеть стоматологий", "contacted"],
  ["Фёдор", "Зайцев", "Агентство путешествий", "contacted"],
  ["Милана", "Сорокина", "Productions, видеопродакшн", "approved"],
  ["Руслан", "Хасанов", "Ремонт коммерческих помещений", "approved"],
  ["Арина", "Морозова", "Детские развивающие центры", "meeting"],
  ["Глеб", "Воронов", "Производство кормов", "meeting"],
  ["Софья", "Кузнецова", "Консалтинг по ВЭД", "verification"],
  ["Ярослав", "Беляев", "Коттеджные посёлки", "verification"],
  ["Эльвира", "Галиева", "Сеть цветочных салонов", "contract"],
  ["Матвей", "Рябов", "Системы видеонаблюдения", "awaiting_payment"],
  ["Злата", "Панова", "Студия йоги", "proof_sent"],
  ["Виталий", "Крылов", "Ресейл автомобилей", "rejected"],
];

async function main() {
  const admin = await prisma.admin.findFirstOrThrow({ where: { email: "test@local" } });
  const board = await prisma.taskBoard.findFirst();
  const cols = board ? await prisma.taskColumn.findMany({ where: { boardId: board.id }, orderBy: { order: "asc" } }) : [];
  const cats = Object.fromEntries((await prisma.eventCategory.findMany()).map(c => [c.name, c.id]));

  const tariffs = await Promise.all([
    prisma.tariff.create({ data: { title: "Резидент · год", price: 360000, months: 12, period: "12 месяцев", order: 0, description: "Все встречи, мастермайнд-группа, Quantum Coffee" } }),
    prisma.tariff.create({ data: { title: "Резидент · полгода", price: 210000, months: 6, period: "6 месяцев", order: 1 } }),
    prisma.tariff.create({ data: { title: "Пробный месяц", price: 45000, months: 1, period: "1 месяц", order: 2 } }),
  ]);

  // ─── Резиденты ───
  const users = [] as { id: string; first: string }[];
  for (let i = 0; i < PEOPLE.length; i++) {
    const [first, last, biz] = PEOPLE[i];
    const phoneDigits = `7900${String(1000000 + i * 37129).slice(0, 7)}`;
    let stage = "active";
    let paidUntil: Date | null = at(40 + Math.floor(rnd() * 280), 23, 59);
    if (i >= 36 && i < 39) stage = "onboarding";
    if (i >= 39) { stage = "left"; paidUntil = at(-20 - i, 23, 59); }
    if ([4, 11, 19].includes(i)) paidUntil = at(3 + i % 9, 23, 59);
    if ([8, 27].includes(i)) paidUntil = at(-4 - (i % 5), 23, 59);
    const joinedAt = at(-30 - Math.floor(rnd() * 600));
    const u = await prisma.user.create({
      data: {
        telegramId: String(900000000 + i * 1311),
        username: null,
        firstName: first,
        lastName: last,
        phone: `+7 900 ${phoneDigits.slice(4, 7)}-${phoneDigits.slice(7, 9)}-${phoneDigits.slice(9, 11)}`,
        phoneDigits,
        status: stage === "left" ? "blocked" : "active",
        source: pick(["manual", "bot_start", "excel"]),
        bizField: biz,
        bizDescription: biz,
        about: "Открыт к партнёрствам и обмену опытом",
        birthday: `19${70 + (i % 25)}-${String(1 + (i % 12)).padStart(2, "0")}-${String(3 + (i % 25)).padStart(2, "0")}`,
        paidUntil,
        tariffId: pick(tariffs).id,
        stage,
        stageChangedAt: at(-(i % 20) - 1),
        onboardingUntil: stage === "onboarding" ? at(5 + i % 7) : null,
        joinedAt,
        leftAt: stage === "left" ? at(-15 - i) : null,
        leftReason: stage === "left" ? "Переезд в другой город" : null,
        legalType: pick(["ooo", "ip", "ooo"]),
        isModerator: i < 3,
        createdAt: joinedAt,
      },
    });
    users.push({ id: u.id, first });
    await prisma.membershipLog.create({
      data: { userId: u.id, from: joinedAt, until: paidUntil, months: 12, amount: 360000, tariffId: tariffs[0].id, source: "manual", adminName: admin.name, createdAt: joinedAt },
    });
    if (i % 3 === 0) {
      await prisma.membershipLog.create({
        data: { userId: u.id, months: 6, amount: 210000, tariffId: tariffs[1].id, source: "manual", adminName: admin.name, note: "Продление", createdAt: at(-Math.floor(rnd() * 150)) },
      });
    }
  }
  // Сотрудник клуба — он же менеджер в воронке
  const manager = await prisma.user.create({
    data: { telegramId: "900999001", firstName: "Анна", lastName: "Соколова", phone: "+7 900 000-00-01", phoneDigits: "79000000001", isStaff: true, stage: "active" },
  });
  await prisma.admin.update({ where: { id: admin.id }, data: { staffUserId: manager.id } });

  // ─── Мастермайнд-группы ───
  const groupNames = ["Стратегия", "Рост", "Масштаб", "Лидеры", "Новые горизонты"];
  const groups = [];
  for (let g = 0; g < groupNames.length; g++) {
    groups.push(await prisma.clubGroup.create({
      data: { name: groupNames[g], kind: "mastermind", city: "Краснодар", curatorId: users[g].id, order: g, description: "Еженедельный мастермайнд, 8 участников" },
    }));
  }
  for (let i = 0; i < 36; i++) {
    await prisma.groupMembership.create({ data: { userId: users[i].id, groupId: groups[i % groups.length].id, from: at(-200 + i) } });
    await prisma.user.update({ where: { id: users[i].id }, data: { mmGroup: groupNames[i % groups.length] } });
  }

  // ─── Заявки ───
  for (let i = 0; i < LEADS.length; i++) {
    const [first, last, biz, status] = LEADS[i];
    const created = at(-(i % 9) - 1, 9 + (i % 8), 15);
    const lead = await prisma.lead.create({
      data: {
        botId: "sales", telegramId: String(800000000 + i * 977), firstName: first, lastName: last,
        phone: `+7 900 ${500 + i}-1${i % 10}-2${i % 10}`, phoneDigits: `7900${500 + i}1${i % 10}2${i % 10}`,
        status, role: "Собственник", city: "Краснодар", request: biz, source: pick(["Сайт", "Рекомендация резидента", "Instagram", "Мероприятие"]),
        tariffId: status === "new" ? null : tariffs[i % 2].id,
        assigneeId: manager.id, stageChangedAt: at(-(i % 5)),
        meetingAt: status === "meeting" ? at(2 + i % 3, 12) : null,
        legalType: ["verification", "contract", "awaiting_payment", "proof_sent"].includes(status) ? "ooo" : null,
        legalName: ["verification", "contract", "awaiting_payment", "proof_sent"].includes(status) ? `ООО «${biz.split(" ")[0]} Групп»` : null,
        verified: status === "contract" || status.startsWith("awaiting") || status === "proof_sent" ? "ok" : "pending",
        rejectReason: status === "rejected" ? "Не подходит по обороту" : null,
        createdAt: created,
      },
    });
    await prisma.stageLog.create({ data: { leadId: lead.id, from: "new", to: status, adminName: admin.name, createdAt: at(-(i % 5)) } });
  }
  // Оплаченные заявки за последние месяцы — для воронки в аналитике
  for (let i = 0; i < 14; i++) {
    const created = at(-20 - i * 11);
    const lead = await prisma.lead.create({
      data: { botId: "sales", telegramId: String(810000000 + i), firstName: PEOPLE[i + 20][0], lastName: PEOPLE[i + 20][1], status: "paid", userId: users[i + 20].id, createdAt: created, stageChangedAt: at(-10 - i * 11) },
    });
    await prisma.stageLog.create({ data: { leadId: lead.id, from: "awaiting_payment", to: "paid", adminName: admin.name, createdAt: at(-10 - i * 11) } });
  }

  // ─── Мероприятия ───
  const EVENTS: [string, string, number, number, string, number][] = [
    // название, категория, сдвиг дней, час, место, мест
    ["Бизнес-завтрак: как удвоить выручку без найма", "Бизнес-завтрак", 2, 9, "Ресторан «Терраса», Красная 120", 30],
    ["Падел-турнир резидентов", "Падел", 4, 18, "Padel Club Krasnodar", 16],
    ["Нетворкинг «Партнёрства 2027»", "Нетворкинг", 7, 19, "Лофт «Квартал»", 60],
    ["Экскурсия на производство мебели", "Экскурсия", 11, 11, "Фабрика «Шубин Мебель»", 20],
    ["Бизнес-завтрак: финансы собственника", "Бизнес-завтрак", 16, 9, "Ресторан «Терраса», Красная 120", 30],
    ["Бизнес-завтрак: продажи через партнёров", "Бизнес-завтрак", -5, 9, "Ресторан «Терраса», Красная 120", 30],
    ["Нетворкинг «Осенний сезон»", "Нетворкинг", -12, 19, "Лофт «Квартал»", 60],
    ["Падел: кубок клуба", "Падел", -19, 18, "Padel Club Krasnodar", 16],
    ["Экскурсия на винодельню", "Экскурсия", -26, 11, "Винодельня «Абрамов»", 25],
    ["Бизнес-завтрак: AI в малом бизнесе", "Бизнес-завтрак", -33, 9, "Ресторан «Терраса», Красная 120", 30],
    ["Нетворкинг для новых резидентов", "Нетворкинг", -40, 19, "Коворкинг клуба", 40],
    ["Бизнес-завтрак: найм и команда", "Бизнес-завтрак", -47, 9, "Ресторан «Терраса», Красная 120", 30],
  ];
  const GUESTS = ["Илья", "Мария", "Степан", "Вероника", "Антон", "Лилия", "Семён"];
  for (let e = 0; e < EVENTS.length; e++) {
    const [title, cat, shift, hour, location, max] = EVENTS[e];
    const past = shift < 0;
    const price = cat === "Падел" ? 2500 : cat === "Экскурсия" ? 0 : 1500;
    const ev = await prisma.event.create({
      data: {
        categoryId: cats[cat], title, date: at(shift, hour), location, maxParticipants: max,
        isFree: price === 0, price, description: "Встреча резидентов клуба. Живой формат, разбор кейсов, знакомства.",
        isThisWeek: shift >= 0 && shift < 7, isThisMonth: shift >= 0, walkIns: past ? 2 + (e % 3) : 0,
        groupId: e % 4 === 0 ? groups[e % groups.length].id : null,
      },
    });
    const fill = Math.min(max - 2, Math.round(max * (past ? 0.75 + rnd() * 0.2 : 0.4 + rnd() * 0.45)));
    const start = Math.floor(rnd() * 20);
    for (let k = 0; k < fill && k < 38; k++) {
      const u = users[(start + k) % 38];
      await prisma.eventRegistration.create({
        data: {
          userId: u.id, eventId: ev.id, status: price === 0 || rnd() > 0.15 ? "paid" : "pending",
          paidAmount: price || null, attended: past ? rnd() > 0.12 : null, createdAt: at(shift - 3 - (k % 6), 12),
        },
      });
    }
    const g = 1 + (e % 4);
    for (let k = 0; k < g; k++) {
      await prisma.eventGuest.create({
        data: { eventId: ev.id, firstName: GUESTS[(e + k) % GUESTS.length], lastName: "(гость)", status: "paid", attended: past ? true : null, addedBy: admin.name, paidAmount: price || null },
      });
    }
  }

  // ─── Диалоги ───
  const DIALOGS: [number, string, [string, "u" | "b" | "a"][]][] = [
    [1, "needs_manager", [["Добрый день! Хочу взять с собой партнёра на бизнес-завтрак, можно?", "u"], ["Гостей можно приводить: одно гостевое место на резидента. Передаю менеджеру, чтобы закрепить место.", "b"]]],
    [6, "manager", [["Подскажите, когда ближайшая встреча мастермайнда?", "u"], ["Ваша группа «Масштаб» встречается по четвергам в 19:00. Ближайшая — в этот четверг.", "b"], ["Спасибо! А можно перевестись в группу «Рост»?", "u"], ["Артём, добрый день! Поговорю с куратором и вернусь с ответом сегодня.", "a"]]],
    [9, "bot", [["Какие мероприятия на этой неделе?", "u"], ["На этой неделе: бизнес-завтрак в среду в 9:00 и падел-турнир в пятницу в 18:00. Записать вас?", "b"], ["Запиши на завтрак", "u"], ["Готово, вы записаны. Напомню за день до встречи.", "b"]]],
    [14, "bot", [["Нужен контакт юриста по корпоративному праву", "u"], ["В клубе есть Наталья Комарова — юридическая компания, корпоративное право. Предложить знакомство?", "b"], ["Да, давай", "u"]]],
    [22, "needs_manager", [["Хочу продлить членство на год, пришлите счёт", "u"], ["Передал менеджеру — счёт пришлём сюда же в течение дня.", "b"]]],
  ];
  for (let d = 0; d < DIALOGS.length; d++) {
    const [ui, status, msgs] = DIALOGS[d];
    const dlg = await prisma.dialog.create({ data: { userId: users[ui].id, status, adminId: status === "manager" ? admin.id : null, updatedAt: at(0, 9 + d, 10) } });
    for (let m = 0; m < msgs.length; m++) {
      await prisma.dialogMessage.create({
        data: { dialogId: dlg.id, text: msgs[m][0], fromBot: msgs[m][1] === "b", fromAdmin: msgs[m][1] === "a", createdAt: new Date(at(0, 8 + d, 0).getTime() + m * 4 * 60_000) },
      });
    }
  }

  // ─── Задачи ───
  if (board && cols.length >= 3) {
    const TASKS: [string, number, string, number][] = [
      ["Позвонить по продлению: Сергей Мальцев", 0, "high", 1],
      ["Подготовить зал к нетворкингу", 0, "normal", 6],
      ["Согласовать спикера на бизнес-завтрак", 0, "high", 2],
      ["Собрать обратную связь после падел-турнира", 0, "normal", 5],
      ["Выставить счёт Эльвире Галиевой", 1, "high", 0],
      ["Встреча с основателями: Арина Морозова", 1, "normal", 3],
      ["Обновить базу знаний: регламент гостей", 1, "low", 8],
      ["Фотоотчёт с экскурсии на винодельню", 2, "normal", -20],
      ["Распределить новых резидентов по группам", 2, "normal", -6],
    ];
    for (let t = 0; t < TASKS.length; t++) {
      const [title, col, priority, due] = TASKS[t];
      await prisma.task.create({
        data: {
          title, boardId: board.id, columnId: cols[col].id, position: t, priority, dueAt: at(due, 18),
          doneAt: cols[col].isDone ? at(due, 17) : null, assigneeId: manager.id, createdBy: admin.name, createdById: admin.id,
          doneBy: cols[col].isDone ? admin.name : "", kind: "custom", forWhom: "manager",
        },
      });
    }
  }

  // ─── Рассылки ───
  await prisma.broadcast.create({ data: { name: "Анонс бизнес-завтрака", message: "Друзья, в среду бизнес-завтрак «Как удвоить выручку без найма». Записывайтесь в боте 👇", status: "sent", totalSent: 38, lastRunAt: at(-1, 11), recipientType: "all" } });
  await prisma.broadcast.create({ data: { name: "Напоминание о продлении", message: "Ваше членство заканчивается через 7 дней. Продлить можно в один клик.", status: "active", scheduleType: "recurring", recurringDesc: "Каждый понедельник в 10:00", nextRunAt: at(1, 10), totalSent: 112, recipientType: "all" } });
  await prisma.broadcast.create({ data: { name: "Итоги месяца в клубе", message: "Ноябрь в цифрах: 9 встреч, 214 участников, 17 новых знакомств в Quantum Coffee.", status: "scheduled", scheduleType: "scheduled", scheduledAt: at(1, 12), recipientType: "all" } });

  // ─── Quantum Coffee ───
  const pairs: [number, number, string, string][] = [
    [6, 7, "IT-аутсорсинг и юристы: оба работают с договорами SaaS", "introduced"],
    [2, 14, "Металлоконструкции и мебель: общие поставщики", "introduced"],
    [1, 9, "Кофейни и ресторанный холдинг: обмен опытом франчайзинга", "introduced"],
    [5, 19, "Маркетинг и бренд одежды: продвижение на маркетплейсах", "proposed"],
    [10, 38, "Агрохолдинг и тепличный комплекс: сбыт и логистика", "proposed"],
    [16, 33, "Инвестиции и агентство недвижимости", "introduced"],
  ];
  for (const [a, b, reason, status] of pairs) {
    await prisma.coffeeMatch.create({ data: { aUserId: users[a].id, bUserId: users[b].id, reason, status, introducedAt: status === "introduced" ? at(-Math.floor(rnd() * 20)) : null, rating: status === "introduced" ? 5 : null } });
  }

  console.log("demo ok:", users.length, "резидентов,", LEADS.length + 14, "заявок,", EVENTS.length, "мероприятий");
}

main().finally(() => prisma.$disconnect());
