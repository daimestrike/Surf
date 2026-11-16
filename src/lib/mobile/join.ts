import { prisma } from "@/lib/prisma";
import { phoneDigits } from "@/lib/invite";
import { APP_LEAD_BOT, appLeadKey } from "@/lib/app-lead";
import { notifyManager } from "./club";
import { ApiError } from "./http";

/**
 * «Хочу в клуб» из приложения. Гость оставляет имя и номер — заявка встаёт
 * в воронку панели новым лидом, как из бота продаж, а менеджер получает
 * уведомление. Резидента с этим номером отправляем на вход, повторную
 * заявку не дублируем.
 */

const PER_HOUR_LIMIT = 30;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function joinRequest(input: { name: string; phone: string; comment: string }) {
  const name = input.name.trim().replace(/\s+/g, " ").slice(0, 80);
  const comment = input.comment.trim().slice(0, 1000);
  const digits = phoneDigits(input.phone);
  if (name.length < 2) throw new ApiError(400, "bad_name", "Как к вам обращаться? Напишите имя.");
  if (!digits) throw new ApiError(400, "bad_phone", "Проверьте номер телефона — в нём должно быть 10–11 цифр.");

  const resident = await prisma.user.findFirst({ where: { phoneDigits: digits, isDuplicate: false, status: "active", isStaff: false } });
  if (resident) {
    throw new ApiError(409, "already_member", "Этот номер уже есть в клубе. Войдите по нему — код придёт от бота клуба.");
  }

  // Открытая заявка с этим номером уже есть — из бота или из приложения
  const open = await prisma.lead.findFirst({
    where: { phoneDigits: digits, status: { notIn: ["paid", "rejected"] } },
    orderBy: { createdAt: "desc" },
  });
  if (open) {
    if (comment && !open.notes.includes(comment)) {
      await prisma.lead.update({
        where: { id: open.id },
        data: { notes: [open.notes, `Из приложения: ${comment}`].filter(Boolean).join("\n") },
      });
    }
    return { status: "exists" as const, message: "Заявка уже у менеджера — он свяжется с вами по этому номеру." };
  }

  // Защита от потока ботов: заявки из приложения не должны забить воронку
  const lastHour = await prisma.lead.count({ where: { botId: APP_LEAD_BOT, createdAt: { gte: new Date(Date.now() - 3600_000) } } });
  if (lastHour >= PER_HOUR_LIMIT) throw new ApiError(429, "too_many", "Сейчас много заявок. Попробуйте через час или позвоните в клуб.");

  const [firstName, ...rest] = name.split(" ");
  const key = appLeadKey(digits);
  const data = {
    firstName, lastName: rest.join(" ") || null,
    phone: input.phone.trim().slice(0, 40), phoneDigits: digits,
    status: "new", source: "app", step: "app_request",
    notes: comment ? `Из приложения: ${comment}` : "Заявка из приложения",
  };
  // Отклонённую раньше заявку из приложения открываем заново, а не плодим вторую
  const lead = await prisma.lead.upsert({
    where: { botId_telegramId: { botId: APP_LEAD_BOT, telegramId: key } },
    create: { botId: APP_LEAD_BOT, telegramId: key, ...data },
    update: { ...data, rejectReason: null, stageChangedAt: new Date() },
  });

  await notifyManager(
    `🙋 <b>Заявка в клуб из приложения</b>\n\n` +
    `👤 <b>${esc(name)}</b>\n📱 <code>${esc(lead.phone ?? digits)}</code>` +
    (comment ? `\n\n💬 ${esc(comment)}` : "") +
    `\n\nЗаявка — в воронке панели, этап «Новые».`,
  );
  return { status: "created" as const, message: "Заявка отправлена. Менеджер клуба свяжется с вами по этому номеру." };
}
