import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, realpath, rm, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { mastermindStats, type MastermindMeetingView } from "../src/lib/mastermind-view";

let directory = "";
let prisma: PrismaClient;
let service: typeof import("../src/lib/mastermind");
const originalUrl = process.env.DATABASE_URL;
const execute = promisify(execFile);

test.before(async () => {
  directory = await mkdtemp(path.join(await realpath(tmpdir()), "wbsurf-mastermind-test-"));
  const database = path.join(directory, "mastermind.db");
  await writeFile(database, "", { flag: "wx" });
  process.env.DATABASE_URL = `file:${database}`;
  await execute(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--schema", path.resolve("prisma/schema.prisma")], { env: process.env, timeout: 60000 });
  ({ prisma } = await import("../src/lib/prisma"));
  service = await import("../src/lib/mastermind");
});
test.after(async () => {
  if (prisma) await prisma.$disconnect();
  if (directory) await rm(directory, { recursive: true, force: true });
  if (originalUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalUrl;
});

async function fixture() {
  const paidUntil = new Date("2027-03-01T20:59:59Z");
  const user = await prisma.user.create({ data: { firstName: "Александр", lastName: "Резидент", paidUntil, inn: "123456789012" } });
  const other = await prisma.user.create({ data: { firstName: "Другой резидент" } });
  const group = await prisma.clubGroup.create({ data: { name: "Тестовый мастермайнд" } });
  await prisma.groupMembership.createMany({ data: [{ userId: user.id, groupId: group.id }, { userId: other.id, groupId: group.id }] });
  const meeting = await service.createMastermind({ groupId: group.id, title: "Разбор запросов", date: "2026-10-10T19:00", price: "10000" });
  const registration = meeting.registrations.find(r => r.userId === user.id)!;
  return { user, other, group, meeting, registration, paidUntil };
}
async function invoiceFixture() {
  const fixtureData = await fixture();
  const invoice = await service.issueMastermindInvoice(fixtureData.meeting.id, fixtureData.registration.id, { amount: "10000", dueDate: "2026-10-09" }, "Менеджер");
  return { ...fixtureData, invoice };
}
function payment(amount = "10000", extra: Record<string, unknown> = {}) {
  return { requestId: randomUUID(), amount, kind: "payment", date: "2026-09-30", method: "transfer", note: "Тест", ...extra };
}

test("Встреча получает только действующих резидентов выбранной группы, включая участников нескольких групп", async () => {
  const { user, group, meeting } = await fixture();
  const second = await prisma.clubGroup.create({ data: { name: "Вторая группа" } });
  await prisma.groupMembership.create({ data: { userId: user.id, groupId: second.id } });
  const inactive = await prisma.user.create({ data: { firstName: "Бывший резидент", stage: "left" } });
  const staff = await prisma.user.create({ data: { firstName: "Сотрудник", isStaff: true } });
  await prisma.groupMembership.createMany({ data: [{ userId: inactive.id, groupId: group.id }, { userId: staff.id, groupId: group.id }] });
  const next = await service.createMastermind({ groupId: group.id, previousId: meeting.id, title: "Следующая", date: "2026-10-17T19:00", price: "10000" });
  assert.equal(next.registrations.length, 2);
  assert.ok(next.registrations.some(r => r.userId === user.id));
  assert.equal(next.date.toISOString(), "2026-10-17T16:00:00.000Z");
  await assert.rejects(service.addMastermindParticipant(meeting.id, { userId: staff.id }), /только действующего/);
});

test("Счет сохраняет сумму и описание при редактировании встречи; повторное выставление не создаёт второй", async () => {
  const { meeting, registration, invoice } = await invoiceFixture();
  await service.updateMastermind(meeting.id, { title: "Новое название", description: "", location: "", date: "2026-10-11T20:00", price: "12000" });
  const repeated = await service.issueMastermindInvoice(meeting.id, registration.id, { amount: "12000" }, "Менеджер");
  assert.equal(repeated.id, invoice.id);
  assert.equal(repeated.amountMinor, 1000000);
  assert.equal(repeated.description, invoice.description);
  assert.match(repeated.description, /Разбор запросов/);
});

test("Частичная оплата и возврат сохраняют историю и не продлевают членство клуба", async () => {
  const { user, invoice, paidUntil } = await invoiceFixture();
  await service.recordMastermindPayment(invoice.id, payment("4000"), "Менеджер");
  assert.equal((await prisma.mastermindInvoice.findUniqueOrThrow({ where: { id: invoice.id } })).paidMinor, 400000);
  await service.recordMastermindPayment(invoice.id, payment("6000"), "Менеджер");
  await service.recordMastermindPayment(invoice.id, payment("1500", { kind: "refund" }), "Менеджер");
  const saved = await prisma.mastermindInvoice.findUniqueOrThrow({ where: { id: invoice.id }, include: { payments: true } });
  assert.equal(saved.paidMinor, 850000);
  assert.equal(saved.payments.length, 3);
  assert.equal(saved.payments.reduce((s, p) => s + p.amountMinor, 0), 850000);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).paidUntil?.getTime(), paidUntil.getTime());
  assert.equal(await prisma.membershipLog.count({ where: { userId: user.id } }), 0);
  assert.equal(await prisma.invoice.count({ where: { userId: user.id } }), 0);
});

test("Повтор запроса оплаты идемпотентен, конфликтующий повтор и превышение суммы отклоняются", async () => {
  const { invoice } = await invoiceFixture();
  const input = payment("3000");
  await service.recordMastermindPayment(invoice.id, input, "Менеджер");
  await service.recordMastermindPayment(invoice.id, input, "Менеджер");
  await assert.rejects(service.recordMastermindPayment(invoice.id, { ...input, amount: "4000" }, "Менеджер"), /другие данные/);
  await assert.rejects(service.recordMastermindPayment(invoice.id, payment("8000"), "Менеджер"), /превышает остаток/);
  await assert.rejects(service.recordMastermindPayment(invoice.id, payment("4000", { kind: "refund" }), "Менеджер"), /Возврат превышает/);
  assert.equal(await prisma.mastermindPayment.count({ where: { invoiceId: invoice.id } }), 1);
});

test("Параллельные платежи не превышают сумму счета", async () => {
  const { invoice } = await invoiceFixture();
  const results = await Promise.allSettled([service.recordMastermindPayment(invoice.id, payment("7000"), "А"), service.recordMastermindPayment(invoice.id, payment("7000"), "Б")]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal((await prisma.mastermindInvoice.findUniqueOrThrow({ where: { id: invoice.id } })).paidMinor, 700000);
});

test("Состав прошлой встречи сохраняется; следующая встреча получает текущую группу и новые неоплаченные участия", async () => {
  const { user, other, group, meeting, invoice } = await invoiceFixture();
  await service.recordMastermindPayment(invoice.id, payment(), "Менеджер");
  await prisma.groupMembership.updateMany({ where: { userId: other.id, groupId: group.id }, data: { to: new Date() } });
  const fresh = await prisma.user.create({ data: { firstName: "Новый участник" } });
  await prisma.groupMembership.create({ data: { userId: fresh.id, groupId: group.id } });
  const next = await service.createMastermind({ groupId: group.id, previousId: meeting.id, title: "Следующая", date: "2026-10-17T19:00", price: "10000" });
  assert.deepEqual(new Set(next.registrations.map(r => r.userId)), new Set([user.id, fresh.id]));
  assert.ok(next.registrations.every(r => r.invoice === null && r.attended === null));
  assert.equal(await prisma.mastermindRegistration.count({ where: { meetingId: meeting.id } }), 2);
  await assert.rejects(service.createMastermind({ groupId: group.id, previousId: meeting.id, title: "Рано", date: "2026-10-01T19:00", price: "10000" }), /позже предыдущей/);
});

test("Не резидента нельзя записать во встречу; оплаченное участие отменяется только после возврата", async () => {
  const { meeting, registration, invoice } = await invoiceFixture();
  // Резидента не из группы теперь можно — гостем (см. тест про гостей). Сотрудника и ушедшего — нет
  const staff = await prisma.user.create({ data: { firstName: "Сотрудник", isStaff: true } });
  await assert.rejects(service.addMastermindParticipant(meeting.id, { userId: staff.id }), /только действующего/);
  await service.recordMastermindPayment(invoice.id, payment(), "Менеджер");
  await assert.rejects(service.updateMastermindParticipant(meeting.id, registration.id, { cancelled: true }), /возврат/);
  await service.recordMastermindPayment(invoice.id, payment("10000", { kind: "refund" }), "Менеджер");
  await service.updateMastermindParticipant(meeting.id, registration.id, { cancelled: true });
  await assert.rejects(service.updateMastermindParticipant(meeting.id, registration.id, { attended: true }), /отменено/);
  assert.equal((await prisma.mastermindRegistration.findUniqueOrThrow({ where: { id: registration.id } })).cancelled, true);
});

test("Аналитика учитывает возвраты и только отмеченную посещаемость, исключает отменённых", async () => {
  const { meeting, registration, invoice } = await invoiceFixture();
  await service.recordMastermindPayment(invoice.id, payment("5000"), "Менеджер");
  await service.recordMastermindPayment(invoice.id, payment("1000", { kind: "refund" }), "Менеджер");
  await service.updateMastermindParticipant(meeting.id, registration.id, { attended: true });
  const result = await prisma.mastermindMeeting.findUniqueOrThrow({ where: { id: meeting.id }, include: service.mastermindInclude });
  const stats = mastermindStats(JSON.parse(JSON.stringify([result])) as MastermindMeetingView[]);
  assert.equal(stats.paidMinor, 400000); assert.equal(stats.debtMinor, 600000);
  assert.equal(stats.attended, 1); assert.equal(stats.absent, 0); assert.equal(stats.unmarked, 1);
  assert.equal(stats.withoutInvoice, 1);
});

test("Ошибочные даты и суммы отклоняются до записи", async () => {
  const { group } = await fixture();
  const input = { groupId: group.id, title: "Ошибка", price: "10000" };
  await assert.rejects(service.createMastermind({ ...input, date: "2026-02-30T12:00" }), /Некорректная дата/);
  await assert.rejects(service.createMastermind({ ...input, date: "2026-10-02T25:00" }), /Некорректная дата/);
  await assert.rejects(service.createMastermind({ ...input, date: "2026-10-02T12:00", price: "-10" }), /сумму/);
});

test("Встреча на несколько дней: период сохраняется, конец позже начала", async () => {
  const { group } = await fixture();
  const input = { groupId: group.id, title: "Выезд", price: "10000", date: "2026-10-01T06:00" };
  const trip = await service.createMastermind({ ...input, endDate: "2026-10-03T18:00" });
  assert.equal(trip.endDate?.toISOString(), "2026-10-03T15:00:00.000Z");
  await assert.rejects(service.createMastermind({ ...input, endDate: "2026-10-01T05:00" }), /позже начала/);
  await assert.rejects(service.createMastermind({ ...input, endDate: "2026-10-01T06:00" }), /позже начала/);
  // Конец можно убрать — останется обычная встреча с одним временем начала
  const plain = await service.updateMastermind(trip.id, { title: "Выезд", description: "", location: "", date: "2026-10-01T06:00", endDate: "", price: "10000" });
  assert.equal(plain.endDate, null);
  const { formatPeriod } = await import("../src/lib/mastermind-view");
  assert.equal(formatPeriod("2026-10-01T03:00:00Z", "2026-10-03T15:00:00Z"), "01.10, 06:00 — 03.10.2026, 18:00");
  assert.equal(formatPeriod("2026-10-01T07:00:00Z", "2026-10-01T15:00:00Z"), "01.10.2026, 10:00–18:00");
  assert.equal(formatPeriod("2026-10-01T16:00:00Z"), "01.10.2026, 19:00");
});

test("Добавочная миграция повторно запускается, создаёт резервную копию и сохраняет данные", async () => {
  const { meeting, invoice } = await invoiceFixture();
  await service.recordMastermindPayment(invoice.id, payment("500"), "Менеджер");
  const env = { ...process.env, MASTERMIND_BACKUP_DIR: path.join(directory, "backups") };
  for (let run = 0; run < 2; run++) await execute(process.execPath, ["--import", "tsx", "scripts/migrate-mastermind.ts"], { env, timeout: 60000 });
  assert.equal((await prisma.mastermindInvoice.findUniqueOrThrow({ where: { id: invoice.id } })).paidMinor, 50000);
  assert.ok(await prisma.mastermindMeeting.findUnique({ where: { id: meeting.id } }));
  assert.equal((await readdir(path.join(directory, "backups"))).length, 2);
});

test("Гости: резидент другой группы — гостем со счётом, не переносится в следующую встречу; гость не из клуба — без карточки", async () => {
  const { group, meeting } = await fixture();
  const outsiderGroup = await prisma.clubGroup.create({ data: { name: "Другая группа" } });
  const visitor = await prisma.user.create({ data: { firstName: "Гостья", lastName: "Изкоманды", phone: "+7 900 111-22-33", phoneDigits: "79001112233" } });
  await prisma.groupMembership.create({ data: { userId: visitor.id, groupId: outsiderGroup.id } });
  const left = await prisma.user.create({ data: { firstName: "Ушедший", stage: "left" } });

  // Резидент из другой группы — гостем, со счётом как у участника
  const reg = await service.addMastermindParticipant(meeting.id, { userId: visitor.id });
  assert.equal(reg.isGuest, true);
  await assert.rejects(service.addMastermindParticipant(meeting.id, { userId: visitor.id }), /уже на встрече/);
  await assert.rejects(service.addMastermindParticipant(meeting.id, { userId: left.id }), /действующего резидента/);
  const invoice = await service.issueMastermindInvoice(meeting.id, reg.id, { amount: "10000" }, "Менеджер");
  assert.equal(invoice.amountMinor, 1_000_000);

  // Отменили и вернули — снова гостем, без требования состоять в группе
  await service.updateMastermindParticipant(meeting.id, reg.id, { cancelled: true });
  const back = await service.updateMastermindParticipant(meeting.id, reg.id, { cancelled: false });
  assert.equal(back.cancelled, false);

  // Следующая встреча группы — только её состав
  const next = await service.createMastermind({ groupId: group.id, previousId: meeting.id, title: "Следующая", date: "2026-10-24T19:00", price: "10000" });
  assert.ok(!next.registrations.some(r => r.userId === visitor.id), "гость не переносится");

  // Гость не из клуба: телефон резидента не пропускаем, двойную запись — тоже
  await assert.rejects(service.addMastermindGuest(meeting.id, { firstName: "Кто-то", phone: "8 (900) 111-22-33" }, "Менеджер"), /у резидента Гостья Изкоманды/);
  const guest = await service.addMastermindGuest(meeting.id, { firstName: "Пётр", lastName: "Партнёр", phone: "+7 999 000-00-01", note: "от Александра" }, "Анна");
  assert.equal(guest.addedBy, "Анна");
  await assert.rejects(service.addMastermindGuest(meeting.id, { firstName: "Пётр2", phone: "79990000001" }, "Анна"), /уже записан/);
  assert.equal(await prisma.user.count({ where: { firstName: "Пётр" } }), 0, "карточку резидента не заводим");

  await service.updateMastermindGuest(meeting.id, guest.id, { attended: true });
  const view = await prisma.mastermindMeeting.findUniqueOrThrow({ where: { id: meeting.id }, include: service.mastermindInclude });
  const stats = mastermindStats([JSON.parse(JSON.stringify(view)) as MastermindMeetingView]);
  assert.equal(stats.guests, 2, "гость-резидент и гость не из клуба");
  assert.equal(stats.attended, 1);

  await assert.rejects(service.deleteMastermindGuest(next.id, guest.id), /не найден/, "чужая встреча — не удаляем");
  await service.deleteMastermindGuest(meeting.id, guest.id);
  assert.equal(await prisma.mastermindGuest.count(), 0);
});
