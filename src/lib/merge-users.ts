import type { Prisma, User } from "@prisma/client";

/**
 * Объединение двух карточек одного человека: всё, что висит на дубле,
 * переезжает на оставшуюся карточку, а сам дубль удаляется.
 *
 * Раньше переносились только записи, платежи и диалоги. Связи, появившиеся
 * позже вместе с CRM (задачи, журнал этапов, группы, история членства,
 * документы, кофе-пары, заявки, мастермайнд), оставались на дубле, и база
 * не давала его удалить: «Foreign key constraint violated». На каскадное
 * удаление тоже не полагаемся: на проде часть таблиц создавалась добавочной
 * миграцией, и каскада в них может не быть. Да и каскад не перенёс бы историю,
 * а стёр бы её.
 *
 * Здесь перечислены все связи с User из schema.prisma. Новая связь в схеме —
 * новая строка здесь, иначе объединение снова начнёт падать.
 */
export async function mergeUsers(tx: Prisma.TransactionClient, keepId: string, deleteId: string): Promise<void> {
  const [keep, del] = await Promise.all([
    tx.user.findUniqueOrThrow({ where: { id: keepId } }),
    tx.user.findUniqueOrThrow({ where: { id: deleteId } }),
  ]);
  const move = { where: { userId: deleteId }, data: { userId: keepId } };

  // ── Связи с уникальностью: пересечения не переносим, а убираем у дубля ──

  // Запись на мероприятие: пара (человек, мероприятие) уникальна
  const keepEvents = new Set((await tx.eventRegistration.findMany({ where: { userId: keepId }, select: { eventId: true } })).map(r => r.eventId));
  for (const reg of await tx.eventRegistration.findMany({ where: { userId: deleteId } })) {
    if (keepEvents.has(reg.eventId)) await tx.eventRegistration.delete({ where: { id: reg.id } });
    else await tx.eventRegistration.update({ where: { id: reg.id }, data: { userId: keepId } });
  }

  // Запись на встречу мастермайнда: пара (встреча, человек) уникальна. Со
  // своей записью дубль уносит и счёт к ней — счёт важнее, оставляем ту, где он есть
  const keepMeetings = new Map((await tx.mastermindRegistration.findMany({ where: { userId: keepId }, include: { invoice: true } })).map(r => [r.meetingId, r]));
  for (const reg of await tx.mastermindRegistration.findMany({ where: { userId: deleteId }, include: { invoice: true } })) {
    const mine = keepMeetings.get(reg.meetingId);
    if (!mine) { await tx.mastermindRegistration.update({ where: { id: reg.id }, data: { userId: keepId } }); continue; }
    if (reg.invoice && !mine.invoice) {
      // Счёт висит на записи дубля: оставляем её, а пустую запись оставшейся карточки убираем
      await tx.mastermindRegistration.delete({ where: { id: mine.id } });
      await tx.mastermindRegistration.update({ where: { id: reg.id }, data: { userId: keepId } });
    } else if (!reg.invoice) {
      await tx.mastermindRegistration.delete({ where: { id: reg.id } });
    } else {
      throw new Error("У обеих карточек есть счёт за одну и ту же встречу мастермайнда — разберите вручную, какой из них действующий");
    }
  }

  // Анкета нетворкинга — одна на человека
  const delProfile = await tx.networkingProfile.findUnique({ where: { userId: deleteId } });
  if (delProfile) {
    const keepProfile = await tx.networkingProfile.findUnique({ where: { userId: keepId } });
    if (keepProfile) await tx.networkingProfile.delete({ where: { userId: deleteId } });
    else await tx.networkingProfile.update({ where: { userId: deleteId }, data: { userId: keepId } });
  }

  // Учётка администратора, привязанная к карточке сотрудника, — одна на карточку
  const delAdmin = await tx.admin.findUnique({ where: { staffUserId: deleteId } });
  if (delAdmin) {
    const keepAdmin = await tx.admin.findUnique({ where: { staffUserId: keepId } });
    await tx.admin.update({ where: { id: delAdmin.id }, data: { staffUserId: keepAdmin ? null : keepId } });
  }

  // Участие в группе клуба: открытое участие в той же группе уже есть — второе не нужно
  const keepOpen = new Set((await tx.groupMembership.findMany({ where: { userId: keepId, to: null }, select: { groupId: true } })).map(m => m.groupId));
  for (const m of await tx.groupMembership.findMany({ where: { userId: deleteId } })) {
    if (!m.to && keepOpen.has(m.groupId)) await tx.groupMembership.delete({ where: { id: m.id } });
    else await tx.groupMembership.update({ where: { id: m.id }, data: { userId: keepId } });
  }

  // Кофе-пара самого с собой после объединения бессмысленна — убираем,
  // остальные переносим на оставшуюся карточку
  await tx.coffeeMatch.deleteMany({
    where: { OR: [{ aUserId: deleteId, bUserId: keepId }, { aUserId: keepId, bUserId: deleteId }] },
  });
  await tx.coffeeMatch.updateMany({ where: { aUserId: deleteId }, data: { aUserId: keepId } });
  await tx.coffeeMatch.updateMany({ where: { bUserId: deleteId }, data: { bUserId: keepId } });

  // ── Простые связи: всё переезжает как есть ──
  await tx.payment.updateMany(move);
  await tx.invoice.updateMany(move);
  await tx.dialog.updateMany(move);
  await tx.broadcastRecipient.updateMany(move);
  await tx.groupMember.updateMany(move);
  await tx.document.updateMany(move);
  await tx.membershipLog.updateMany(move);
  await tx.stageLog.updateMany(move);
  await tx.task.updateMany(move);
  await tx.lead.updateMany(move);

  // Дубль мог быть ответственным или куратором — эту роль берёт оставшаяся карточка
  await tx.user.updateMany({ where: { assigneeId: deleteId, id: { not: keepId } }, data: { assigneeId: keepId } });
  await tx.lead.updateMany({ where: { assigneeId: deleteId }, data: { assigneeId: keepId } });
  await tx.task.updateMany({ where: { assigneeId: deleteId }, data: { assigneeId: keepId } });
  // Участие в задачах: у оставшейся карточки та же задача может уже быть —
  // ключ составной, поэтому переносим по одной, без дублей
  for (const m of await tx.taskMember.findMany({ where: { userId: deleteId } })) {
    await tx.taskMember.upsert({ where: { taskId_userId: { taskId: m.taskId, userId: keepId } }, create: { taskId: m.taskId, userId: keepId }, update: {} });
  }
  await tx.taskMember.deleteMany({ where: { userId: deleteId } });
  await tx.clubGroup.updateMany({ where: { curatorId: deleteId }, data: { curatorId: keepId } });
  await tx.user.updateMany({ where: { duplicateOfId: deleteId }, data: { duplicateOfId: keepId } });

  // Telegram ID и код приглашения уникальны: освобождаем их удалением дубля
  // и только потом дописываем в оставшуюся карточку
  await tx.user.delete({ where: { id: deleteId } });
  await tx.user.update({ where: { id: keepId }, data: { ...mergedFields(keep, del), isDuplicate: false, duplicateOfId: null } });
}

/**
 * Что дописать в оставшуюся карточку из дубля.
 *
 * Только пустое: заполненное у оставшейся карточки менеджер выбрал сам, когда
 * решил её оставить. Без этого объединение теряло данные — оставили карточку
 * из таблицы, а телефон, Telegram ID и ИНН были у карточки из бота.
 */
export function mergedFields(keep: User, del: User): Prisma.UserUncheckedUpdateInput {
  const data: Prisma.UserUncheckedUpdateInput = {};
  const empty = (v: unknown) => v === null || v === undefined || v === "";

  // Telegram ID — главный: по нему бот узнаёт человека
  if (empty(keep.telegramId) && !empty(del.telegramId)) {
    data.telegramId = del.telegramId;
    data.inviteCode = null; // человек уже в боте — приглашение не нужно
  }
  if (empty(keep.phone) && !empty(del.phone)) {
    data.phone = del.phone;
    data.phoneDigits = del.phoneDigits;
  }

  const fill = [
    "username", "lastName", "bizField", "bizDescription", "about", "mmGroup", "internalNote",
    "legalType", "legalName", "inn", "requisites", "contractFile", "invoiceFile",
  ] as const;
  for (const key of fill) {
    if (empty(keep[key]) && !empty(del[key])) (data as Record<string, unknown>)[key] = del[key];
  }
  // Имя: карточку из бота назвал сам Telegram («Маша 🌸»), а менеджер вписал из
  // списка клуба — его имя точнее
  const botMade = (src: string) => src.startsWith("bot_");
  if (botMade(keep.source) && !botMade(del.source) && del.firstName.trim()) {
    data.firstName = del.firstName;
    if (del.lastName?.trim()) data.lastName = del.lastName;
  }
  if (!keep.isModerator && del.isModerator) data.isModerator = true;

  // Ответственный — если он не одна из двух объединяемых карточек
  if (!keep.assigneeId && del.assigneeId && del.assigneeId !== keep.id && del.assigneeId !== del.id) {
    data.assigneeId = del.assigneeId;
  }

  // Даты отправки идут парой со своим файлом
  if (data.contractFile) data.contractSentAt = del.contractSentAt;
  if (data.invoiceFile) data.invoiceSentAt = del.invoiceSentAt;
  if (!keep.companyCheck && del.companyCheck) {
    data.companyCheck = del.companyCheck;
    data.companyCheckedAt = del.companyCheckedAt;
  }

  // Заметки складываем: в каждой могло быть своё
  if (del.notes && del.notes !== keep.notes) {
    data.notes = keep.notes ? `${keep.notes}\n\n${del.notes}` : del.notes;
  }

  // Членство — по более поздней оплате, вместе с её тарифом
  if (del.paidUntil && (!keep.paidUntil || del.paidUntil > keep.paidUntil)) {
    data.paidUntil = del.paidUntil;
    if (del.tariffId) data.tariffId = del.tariffId;
  } else if (!keep.tariffId && del.tariffId) {
    data.tariffId = del.tariffId;
  }

  // В клубе — с более ранней даты из двух
  if (del.joinedAt && (!keep.joinedAt || del.joinedAt < keep.joinedAt)) data.joinedAt = del.joinedAt;

  return data;
}
