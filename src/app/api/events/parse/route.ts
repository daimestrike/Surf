import { denyUnlessSection } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { askAI } from "@/lib/ai";

export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("events");
  if (sectionDenied) return sectionDenied;
  const { text } = await req.json();
  if (!text) return NextResponse.json({ error: "No text" }, { status: 400 });

  const now = new Date();
  const year = now.getFullYear();

  const prompt = `Ты — ассистент который извлекает данные о мероприятии из текста.

Текущий год: ${year}

Из текста ниже извлеки данные и верни СТРОГО JSON без лишнего текста:
{
  "title": "название мероприятия",
  "category": "категория (например: Бизнес-завтрак, Воркшоп, Спорт, Нетворкинг, Вечеринка)",
  "description": "описание для участников, 2-4 предложения",
  "date": "YYYY-MM-DDTHH:mm (дата и время, если год не указан — используй ${year})",
  "location": "адрес или место проведения, или null",
  "maxParticipants": число мест (если не указано — 12),
  "price": стоимость участия в рублях числом без пробелов и знака ₽ (если не указана — 0, если сказано «бесплатно» — 0),
  "isFree": true/false (true, только если в тексте прямо сказано, что участие бесплатное),
  "paymentLink": "ссылка на оплату или null",
  "isThisWeek": true/false,
  "isThisMonth": true/false
}

Текст:
${text}`;

  try {
    const raw = await askAI([{ role: "user", content: prompt }], true);
    const parsed = JSON.parse(raw);
    return NextResponse.json(parsed);
  } catch {
    return NextResponse.json({ error: "Не удалось распарсить текст" }, { status: 422 });
  }
}
