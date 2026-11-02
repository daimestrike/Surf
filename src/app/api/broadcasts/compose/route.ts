import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { askAI } from "@/lib/ai";
import { sanitizeTelegramHtml } from "@/lib/tg-html";
import { priceLabel, seatsLabel } from "@/lib/event-input";
import { takenSeats } from "@/lib/seats";

/**
 * Черновик рассылки от AI.
 *
 * Данные о мероприятии уже есть в базе — название, дата, место, цена, места,
 * ссылка на оплату; менеджеру незачем перепечатывать их руками. Он задаёт
 * только цель («напомни, что осталось 3 места», «анонс для всех») и получает
 * готовый текст в Telegram-HTML и название рассылки. Правит и отправляет сам.
 */
export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("broadcasts");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const eventId = body.eventId ? String(body.eventId) : "";
  const brief = String(body.brief ?? "").trim().slice(0, 600);
  const audience = body.audience === "event" ? "event" : "all";
  if (!eventId && !brief) return NextResponse.json({ error: "Выберите мероприятие или опишите, о чём рассылка" }, { status: 400 });

  let eventBlock = "";
  if (eventId) {
    const e = await prisma.event.findUnique({
      where: { id: eventId },
      include: { category: true, registrations: { where: { status: "paid" }, select: { id: true } }, guests: { where: { status: "paid" }, select: { id: true } } },
    });
    if (!e) return NextResponse.json({ error: "Мероприятие не найдено" }, { status: 404 });
    const when = e.date.toLocaleString("ru-RU", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });
    const taken = takenSeats({ registrations: e.registrations, guests: e.guests });
    eventBlock = [
      `Название: ${e.title}`,
      `Категория: ${e.category.name}`,
      `Когда: ${when} (МСК)`,
      e.location ? `Где: ${e.location}` : "Место: не указано — не выдумывай",
      `Стоимость: ${priceLabel(e)}`,
      `Места: ${seatsLabel(e.maxParticipants, taken)}`,
      e.paymentLink ? `Ссылка на оплату: ${e.paymentLink}` : "",
      e.description ? `Описание от организаторов:\n${e.description}` : "",
    ].filter(Boolean).join("\n");
  }

  const system = `Ты пишешь сообщения от бизнес-клуба «Квантум» резидентам в Telegram-бот. Тон — тёплый, деловой, без канцелярита и без штампов («уникальная возможность», «не упустите»). На «вы». Коротко: 400–800 символов, абзацы по 1–3 строки, 1–3 уместных эмодзи максимум.

Правила:
- Используй только факты из карточки мероприятия и задачи. Не выдумывай спикеров, программу, цифры, адреса. Если чего-то нет — не упоминай.
- Дату и время пиши словами по-русски, как в карточке. Время — по Москве, но слово «МСК» не нужно, если не просят.
- ${audience === "event"
    ? "Аудитория — те, кто УЖЕ записан на это мероприятие: не приглашай их записаться, напоминай и готовь к встрече."
    : "Аудитория — все резиденты клуба: приглашай, объясни, зачем идти, и скажи, как записаться — «в боте, кнопка «Мероприятия»» (если в карточке есть ссылка на оплату — можно её дать)."}
- Формат текста — Telegram-HTML: только <b>, <i>, <a href>. Никакого markdown, никаких заголовков решётками. Переносы строк обычные.
- Название рассылки — короткое, для панели менеджера, до 50 символов, без кавычек.

Верни СТРОГО JSON: {"name": "...", "message": "..."}`;

  const user = [
    eventBlock ? `КАРТОЧКА МЕРОПРИЯТИЯ:\n${eventBlock}` : "",
    brief ? `ЗАДАЧА ОТ МЕНЕДЖЕРА: ${brief}` : (audience === "event" ? "ЗАДАЧА: напомнить записавшимся о мероприятии." : "ЗАДАЧА: пригласить резидентов на мероприятие."),
  ].filter(Boolean).join("\n\n");

  try {
    const raw = await askAI([{ role: "system", content: system }, { role: "user", content: user }], true);
    const parsed = JSON.parse(raw) as { name?: unknown; message?: unknown };
    const message = sanitizeTelegramHtml(String(parsed.message ?? "").trim()).slice(0, 3500);
    const name = String(parsed.name ?? "").replace(/["«»]/g, "").trim().slice(0, 60);
    if (!message) throw new Error("пустой текст");
    return NextResponse.json({ name, message });
  } catch (e) {
    console.error("[broadcast-compose]", (e as Error).message);
    return NextResponse.json({ error: "AI сейчас недоступен — попробуйте ещё раз" }, { status: 502 });
  }
}
