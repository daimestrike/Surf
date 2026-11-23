import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sendToTelegram } from "@/lib/tg-send";
import { notifyApp } from "@/lib/mobile/notify";

/** Как обратиться к собеседнику: @username, если он есть */
function contact(u: { username: string | null; telegramId: string | null; phone: string | null }): string {
  if (u.username) return `@${u.username}`;
  if (u.telegramId) return `Telegram ID: <code>${u.telegramId}</code>`;
  // Человека нет в боте — остаётся телефон; без него контакт подскажет менеджер
  return u.phone ? u.phone : "контакт подскажет менеджер клуба";
}

/**
 * Решение менеджера по паре.
 *
 * «Знакомить» — единственное место, где бот пишет резидентам о паре. Пока
 * менеджер не нажал, никто ничего не получает: свести не тех людей нельзя
 * отозвать. Тексты знакомств собраны заранее и только по открытым полям анкет.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("coffee");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const match = await prisma.coffeeMatch.findUnique({ where: { id }, include: { a: true, b: true } });
  if (!match) return NextResponse.json({ error: "Пара не найдена" }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  const action = String(body.action ?? "");

  if (action === "decline") {
    const updated = await prisma.coffeeMatch.update({ where: { id }, data: { status: "declined" } });
    return NextResponse.json({ ok: true, status: updated.status });
  }

  /**
   * Знакомство прошло мимо бота: менеджер свёл людей лично, в чате или они
   * познакомились сами. Пара закрывается так же, как после отправки, но никому
   * ничего не уходит — оценку и заметку менеджер ставит обычным порядком.
   *
   * `done: true` — встреча уже состоялась, тогда обоих сразу возвращаем в подбор.
   */
  if (action === "introduce_manual") {
    if (match.status === "introduced" || match.status === "done") {
      return NextResponse.json({ error: "Пара уже отмечена как познакомленная" }, { status: 400 });
    }
    const done = body.done === true;
    const note = String(body.ratingNote ?? "").trim();
    const updated = await prisma.coffeeMatch.update({
      where: { id },
      data: {
        status: done ? "done" : "introduced",
        introducedAt: new Date(),
        ...(note ? { ratingNote: note } : {}),
      },
    });
    // Пока встреча не отмечена прошедшей, пара видна обоим в боте — как и при
    // обычном знакомстве. После «встреча прошла» оба снова свободны для подбора
    if (done) {
      await prisma.networkingProfile.updateMany({ where: { userId: { in: [match.aUserId, match.bUserId] } }, data: { matchedWith: null } });
    } else {
      await prisma.networkingProfile.updateMany({ where: { userId: match.aUserId }, data: { matchedWith: match.bUserId } });
      await prisma.networkingProfile.updateMany({ where: { userId: match.bUserId }, data: { matchedWith: match.aUserId } });
    }
    return NextResponse.json({ ok: true, status: updated.status });
  }

  // Оценка пары менеджером. Она не просто хранится: удачные и неудачные пары
  // уходят примерами в промт следующего подбора
  if (action === "rate") {
    const rating = Number(body.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return NextResponse.json({ error: "Оценка — целое число от 1 до 5" }, { status: 400 });
    }
    const updated = await prisma.coffeeMatch.update({
      where: { id },
      data: { rating, ratingNote: String(body.ratingNote ?? "").trim() },
    });
    return NextResponse.json({ ok: true, rating: updated.rating });
  }

  // Встреча состоялась (или не состоится) — возвращаем обоих в подбор, не дожидаясь
  // остывания. Саму пару помним, чтобы не свести их повторно
  if (action === "reopen") {
    await prisma.coffeeMatch.update({ where: { id }, data: { status: "done" } });
    await prisma.networkingProfile.updateMany({
      where: { userId: { in: [match.aUserId, match.bUserId] } },
      data: { matchedWith: null },
    });
    return NextResponse.json({ ok: true, status: "done" });
  }

  if (action !== "introduce") {
    return NextResponse.json({ error: "Неизвестное действие" }, { status: 400 });
  }
  if (match.status === "introduced") {
    return NextResponse.json({ error: "Знакомство по этой паре уже отправлено" }, { status: 400 });
  }
  // Хотя бы одному написать должно быть можно: иначе отправлять нечего и
  // знакомство целиком на менеджере — пару он закроет как состоявшуюся сам
  if (!match.a.telegramId && !match.b.telegramId) {
    return NextResponse.json(
      { error: "Ни один из двоих не заходил в бота — познакомьте их сами, тексты ниже, затем отметьте встречу как прошедшую" },
      { status: 400 }
    );
  }

  // Менеджер мог поправить тексты перед отправкой
  const introA = String(body.introA ?? match.introA).trim();
  const introB = String(body.introB ?? match.introB).trim();

  const letter = (about: { firstName: string; lastName: string | null; username: string | null; telegramId: string | null; phone: string | null }, intro: string) =>
    `☕ <b>Квантум Кофе — есть пара!</b>\n\n` +
    `С вами хочет познакомиться <b>${about.firstName}${about.lastName ? " " + about.lastName : ""}</b>.\n\n` +
    (intro ? `${intro}\n\n` : "") +
    `Связаться: ${contact(about)}\n\n` +
    `Напишите первым — или дождитесь сообщения, вам тоже написали.`;

  // Кого нет в боте — пропускаем с понятной причиной, а не считаем сбоем связи
  const notInBot = { ok: false as const, error: "не заходил в бота — передайте знакомство сами" };
  const [resA, resB] = await Promise.all([
    match.a.telegramId ? sendToTelegram(match.a.telegramId, letter(match.b, introA)) : notInBot,
    match.b.telegramId ? sendToTelegram(match.b.telegramId, letter(match.a, introB)) : notInBot,
  ]);

  // Пару считаем состоявшейся, если дошло хотя бы одному: иначе менеджер
  // нажмёт ещё раз и первый получит знакомство дважды
  const anyDelivered = resA.ok || resB.ok;
  if (anyDelivered) {
    await prisma.coffeeMatch.update({
      where: { id },
      data: { status: "introduced", introducedAt: new Date(), introA, introB },
    });
    // В анкетах отмечаем пару — бот показывает её в разделе Квантум Кофе
    await prisma.networkingProfile.updateMany({ where: { userId: match.aUserId }, data: { matchedWith: match.bUserId } });
    await prisma.networkingProfile.updateMany({ where: { userId: match.bUserId }, data: { matchedWith: match.aUserId } });
    // И в приложение — каждому про его собеседника
    const name = (u: { firstName: string; lastName: string | null }) => `${u.firstName}${u.lastName ? " " + u.lastName : ""}`;
    await Promise.all([
      notifyApp(match.aUserId, { kind: "news", title: "Квантум Кофе — есть пара!", body: `С вами хочет познакомиться ${name(match.b)}`, link: "coffee", dedupeKey: `coffee:${id}` }),
      notifyApp(match.bUserId, { kind: "news", title: "Квантум Кофе — есть пара!", body: `С вами хочет познакомиться ${name(match.a)}`, link: "coffee", dedupeKey: `coffee:${id}` }),
    ]);
  }

  return NextResponse.json({
    ok: anyDelivered,
    deliveredA: resA.ok,
    deliveredB: resB.ok,
    errorA: resA.ok ? "" : resA.error ?? "",
    errorB: resB.ok ? "" : resB.error ?? "",
  });
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("coffee");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const match = await prisma.coffeeMatch.findUnique({ where: { id } });
  if (!match) return NextResponse.json({ error: "Пара не найдена" }, { status: 404 });

  await prisma.coffeeMatch.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
