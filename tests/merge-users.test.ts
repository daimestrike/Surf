import test from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { mergeUsers } from "../src/lib/merge-users";

/**
 * Объединение дублей.
 *
 * На проде объединение падало: «Invalid prisma.user.delete() invocation:
 * Foreign key constraint violated». Переносились только записи, платежи и
 * диалоги, а задачи, журнал этапов, группы, членство, документы и прочее,
 * что появилось вместе с CRM, оставалось на дубле — и база не давала его
 * удалить. Здесь у дубля есть всё сразу.
 */

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-merge-test[^/]*\.db$/);

const merge = (keepId: string, deleteId: string) => prisma.$transaction(tx => mergeUsers(tx, keepId, deleteId));

test("Объединение дублей", async t => {
  const bot = await prisma.bot.create({ data: { id: "sales" } });
  const category = await prisma.eventCategory.create({ data: { name: "Встречи" } });
  const event = await prisma.event.create({ data: { categoryId: category.id, title: "Завтрак", description: "", date: new Date() } });
  const event2 = await prisma.event.create({ data: { categoryId: category.id, title: "Ужин", description: "", date: new Date() } });
  const group = await prisma.clubGroup.create({ data: { name: "Мастермайнд 1" } });
  const meeting = await prisma.mastermindMeeting.create({ data: { groupId: group.id, title: "Сессия", date: new Date() } });
  const broadcast = await prisma.broadcast.create({ data: { name: "Анонс", message: "Привет" } });
  const tariff = await prisma.tariff.create({ data: { title: "Год", price: 100000, months: 12 } as never });

  await t.test("дубль со всеми связями объединяется, история переезжает", async () => {
    const keep = await prisma.user.create({ data: { firstName: "Олег", lastName: "Седов", phone: null } });
    const other = await prisma.user.create({ data: { firstName: "Иван", telegramId: "777" } });
    const staff = await prisma.user.create({ data: { firstName: "Менеджер", isStaff: true } });
    const del = await prisma.user.create({
      data: {
        firstName: "Олег", lastName: "Седов", telegramId: "555", username: "sedov",
        phone: "+7 900 000-00-01", phoneDigits: "79000000001", inn: "770000000000",
        paidUntil: new Date("2027-01-01"), tariffId: tariff.id, notes: "из бота", assigneeId: staff.id,
      },
    });

    // Всё, что может висеть на карточке
    await prisma.eventRegistration.create({ data: { userId: del.id, eventId: event.id } });
    await prisma.eventRegistration.create({ data: { userId: keep.id, eventId: event.id } }); // пересечение
    await prisma.eventRegistration.create({ data: { userId: del.id, eventId: event2.id } });
    await prisma.payment.create({ data: { userId: del.id, amount: 1000 } });
    await prisma.invoice.create({ data: { userId: del.id, number: "КВ-1", description: "Взнос", amountMinor: 100, payerName: "Седов" } });
    await prisma.dialog.create({ data: { userId: del.id } });
    await prisma.networkingProfile.create({ data: { userId: del.id } });
    await prisma.coffeeMatch.create({ data: { aUserId: del.id, bUserId: other.id } });
    await prisma.coffeeMatch.create({ data: { aUserId: keep.id, bUserId: del.id } }); // пара сам с собой
    await prisma.broadcastRecipient.create({ data: { broadcastId: broadcast.id, userId: del.id } });
    await prisma.document.create({ data: { userId: del.id, title: "Договор", file: "a.pdf" } });
    await prisma.membershipLog.create({ data: { userId: del.id, months: 12 } });
    await prisma.lead.create({ data: { botId: bot.id, telegramId: "555", firstName: "Олег", userId: del.id } });
    await prisma.lead.create({ data: { botId: bot.id, telegramId: "999", firstName: "Лид", assigneeId: del.id } });
    await prisma.groupMembership.create({ data: { userId: del.id, groupId: group.id } });
    await prisma.groupMembership.create({ data: { userId: keep.id, groupId: group.id } }); // уже в группе
    await prisma.stageLog.create({ data: { userId: del.id, from: "onboarding", to: "active" } });
    await prisma.task.create({ data: { userId: del.id, title: "Позвонить" } });
    await prisma.task.create({ data: { title: "Чужая задача", assigneeId: del.id } });
    // Участник задач: в одной уже есть и оставшаяся карточка — дубля участия быть не должно
    const shared = await prisma.task.create({ data: { title: "Общая", members: { create: [{ userId: del.id }, { userId: keep.id }] } } });
    await prisma.task.create({ data: { title: "Только у дубля", members: { create: [{ userId: del.id }] } } });
    await prisma.mastermindRegistration.create({ data: { meetingId: meeting.id, userId: del.id } });
    await prisma.clubGroup.update({ where: { id: group.id }, data: { curatorId: del.id } });
    await prisma.user.update({ where: { id: other.id }, data: { assigneeId: del.id } });
    await prisma.admin.create({ data: { email: "m@x", password: "x", name: "М", staffUserId: del.id } });
    await prisma.groupMember.create({ data: { chatId: "-1", telegramId: "555", firstName: "Олег", userId: del.id } });

    await merge(keep.id, del.id);

    assert.equal(await prisma.user.count({ where: { id: del.id } }), 0, "дубль не удалён");
    const k = await prisma.user.findUniqueOrThrow({ where: { id: keep.id } });
    // Пустые поля дополнились из дубля
    assert.equal(k.telegramId, "555");
    assert.equal(k.phoneDigits, "79000000001");
    assert.equal(k.inn, "770000000000");
    assert.equal(k.paidUntil?.toISOString(), new Date("2027-01-01").toISOString());
    assert.equal(k.tariffId, tariff.id);
    assert.equal(k.assigneeId, staff.id);
    assert.match(k.notes ?? "", /из бота/);

    // История переехала, пересечения не задвоились
    assert.equal(await prisma.eventRegistration.count({ where: { userId: keep.id } }), 2);
    assert.equal(await prisma.payment.count({ where: { userId: keep.id } }), 1);
    assert.equal(await prisma.invoice.count({ where: { userId: keep.id } }), 1);
    assert.equal(await prisma.dialog.count({ where: { userId: keep.id } }), 1);
    assert.equal(await prisma.networkingProfile.count({ where: { userId: keep.id } }), 1);
    assert.equal(await prisma.coffeeMatch.count({ where: { OR: [{ aUserId: keep.id }, { bUserId: keep.id }] } }), 1);
    assert.equal(await prisma.coffeeMatch.count({ where: { aUserId: keep.id, bUserId: keep.id } }), 0, "пара сам с собой");
    assert.equal(await prisma.document.count({ where: { userId: keep.id } }), 1);
    assert.equal(await prisma.membershipLog.count({ where: { userId: keep.id } }), 1);
    assert.equal(await prisma.lead.count({ where: { userId: keep.id } }), 1);
    assert.equal(await prisma.lead.count({ where: { assigneeId: keep.id } }), 1);
    assert.equal(await prisma.groupMembership.count({ where: { userId: keep.id, to: null } }), 1, "в группе дважды");
    assert.equal(await prisma.stageLog.count({ where: { userId: keep.id } }), 1);
    assert.equal(await prisma.task.count({ where: { userId: keep.id } }), 1);
    assert.equal(await prisma.task.count({ where: { assigneeId: keep.id } }), 1);
    assert.equal(await prisma.taskMember.count({ where: { userId: keep.id } }), 2);
    assert.equal(await prisma.taskMember.count({ where: { taskId: shared.id } }), 1);
    assert.equal(await prisma.mastermindRegistration.count({ where: { userId: keep.id } }), 1);
    assert.equal((await prisma.clubGroup.findUniqueOrThrow({ where: { id: group.id } })).curatorId, keep.id);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: other.id } })).assigneeId, keep.id);
    assert.equal((await prisma.admin.findFirstOrThrow({ where: { email: "m@x" } })).staffUserId, keep.id);
    assert.equal(await prisma.groupMember.count({ where: { userId: keep.id } }), 1);
    assert.equal(await prisma.broadcastRecipient.count({ where: { userId: keep.id } }), 1);
  });

  await t.test("заполненное у оставшейся карточки не затирается", async () => {
    const keep = await prisma.user.create({ data: { firstName: "А", telegramId: "100", phone: "+7 1", phoneDigits: "71", inn: "111", paidUntil: new Date("2028-01-01") } });
    const del = await prisma.user.create({ data: { firstName: "А", telegramId: "200", phone: "+7 2", phoneDigits: "72", inn: "222", paidUntil: new Date("2027-01-01") } });
    await merge(keep.id, del.id);
    const k = await prisma.user.findUniqueOrThrow({ where: { id: keep.id } });
    assert.equal(k.telegramId, "100");
    assert.equal(k.phoneDigits, "71");
    assert.equal(k.inn, "111");
    assert.equal(k.paidUntil?.toISOString(), new Date("2028-01-01").toISOString());
  });

  await t.test("ошибка посередине — ничего не меняется", async () => {
    const keep = await prisma.user.create({ data: { firstName: "Б" } });
    const del = await prisma.user.create({ data: { firstName: "Б", telegramId: "300" } });
    const regK = await prisma.mastermindRegistration.create({ data: { meetingId: meeting.id, userId: keep.id } });
    const regD = await prisma.mastermindRegistration.create({ data: { meetingId: meeting.id, userId: del.id } });
    await prisma.mastermindInvoice.create({ data: { registrationId: regK.id, number: "ММ-1", description: "", amountMinor: 1, payerName: "Б", createdBy: "t" } });
    await prisma.mastermindInvoice.create({ data: { registrationId: regD.id, number: "ММ-2", description: "", amountMinor: 1, payerName: "Б", createdBy: "t" } });
    await prisma.payment.create({ data: { userId: del.id, amount: 5 } });

    await assert.rejects(merge(keep.id, del.id), /мастермайнда/);
    assert.equal(await prisma.user.count({ where: { id: del.id } }), 1, "дубль удалён наполовину");
    assert.equal(await prisma.payment.count({ where: { userId: del.id } }), 1, "платёж уехал, хотя объединение не состоялось");
  });
});
