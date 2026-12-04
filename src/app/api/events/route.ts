import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { parseMskInput } from "@/lib/msk";
import { parseSeats, parsePrice } from "@/lib/event-input";
import { emptyToNull } from "@/lib/user-input";
import { toProofInfo } from "@/lib/proof-info";

export async function GET(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("events");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const filter = searchParams.get("filter");
  // Медиатека добавляет альбом уже после мероприятия, когда оно обычно в архиве,
  // поэтому ей нужен полный список
  const includeArchived = searchParams.get("includeArchived") === "1";

  const events = await prisma.event.findMany({
    where: {
      ...(filter === "week" ? { isThisWeek: true } : {}),
      ...(filter === "month" ? { isThisMonth: true } : {}),
      ...(includeArchived ? {} : { isActive: true }),
    },
    include: {
      category: true,
      registrations: { include: { user: true } },
      // Гости мероприятия — люди не из клуба: их нет ни в боте, ни в резидентах
      guests: { orderBy: { createdAt: "asc" } },
      photos: true,
      // Заметки сотрудников об участниках: раскладываются по карточкам на клиенте
      notes: { orderBy: { createdAt: "asc" } },
    },
    orderBy: { date: "asc" },
  });

  // Признаки чека нужны и в списке участников: менеджер должен иметь возможность
  // вернуться к чеку уже после подтверждения оплаты
  return NextResponse.json(
    events.map(ev => ({ ...ev, registrations: ev.registrations.map(toProofInfo) }))
  );
}

export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("events");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();

  // Проверяем до записи — иначе Prisma падает с 500, а форма показывает «сохранено»
  const title = String(body.title ?? "").trim();
  const categoryName = String(body.category ?? "").trim();
  // Лимит мест необязателен: 0 значит «без ограничения»
  const max = parseSeats(body.maxParticipants);
  // Сумма необязательна: 0 значит «стоимость уточняется»
  const price = parsePrice(body.price);

  if (!title) return NextResponse.json({ error: "Укажите название" }, { status: 400 });
  if (!categoryName) return NextResponse.json({ error: "Укажите категорию" }, { status: 400 });
  if (!body.date) return NextResponse.json({ error: "Укажите дату и время" }, { status: 400 });
  if (max === null) {
    return NextResponse.json({ error: "Лимит мест — целое число больше нуля" }, { status: 400 });
  }
  if (price === null) {
    return NextResponse.json({ error: "Стоимость — целое число рублей, не меньше нуля" }, { status: 400 });
  }

  // Время из формы — московское (datetime-local отдаёт строку без таймзоны)
  const date = parseMskInput(body.date);
  if (isNaN(date.getTime())) return NextResponse.json({ error: "Некорректная дата" }, { status: 400 });

  let category = await prisma.eventCategory.findUnique({ where: { name: categoryName } });
  if (!category) {
    category = await prisma.eventCategory.create({ data: { name: categoryName } });
  }

  const event = await prisma.event.create({
    data: {
      categoryId: category.id,
      title,
      description: body.description,
      date,
      location: body.location,
      maxParticipants: max,
      // Бесплатное участие: реквизиты для него не нужны и не сохраняются
      imageUrl: emptyToNull(body.imageUrl),
      isFree: !!body.isFree,
      // У бесплатного суммы нет по определению
      price: body.isFree ? 0 : price,
      paymentImage: body.isFree ? null : emptyToNull(body.paymentImage),
      paymentLink: body.isFree ? null : body.paymentLink,
      calendarLink: body.calendarLink,
      isThisWeek: body.isThisWeek || false,
      isThisMonth: body.isThisMonth || false,
      showInBot: body.showInBot ?? true,
      isOpen: body.isOpen === true,
    },
    include: { category: true },
  });

  return NextResponse.json(event, { status: 201 });
}
