import test from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { moveLead, moveUser, loadColumns } from "../src/lib/pipeline";

/**
 * Кому пишет бот при смене стадии — решает настройка колонки.
 *
 * Поводом стала встреча с основателями: бот сообщал о ней резиденту, хотя это
 * внутренняя кухня клуба. Теперь у каждой стадии два флага — писать ли
 * человеку и писать ли сотруднику, — и название, которое менеджер может
 * поменять.
 */

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-pipeline-test[^/]*\.db$/);

/**
 * Все исходящие сообщения идут через lib/tg-send → fetch (мост или прямой
 * запрос). Подменяем fetch и запоминаем, кому и что ушло — наружу ничего.
 */
const sent: Array<{ chatId: string; text: string }> = [];
globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
  const body = JSON.parse(String(init?.body ?? "{}"));
  sent.push({ chatId: String(body.chatId ?? body.chat_id ?? ""), text: String(body.text ?? "") });
  return { ok: true, json: async () => ({ ok: true }) };
}) as unknown as typeof fetch;

const STAFF_TG = "5000";
const LEAD_TG = "6000";
const USER_TG = "7000";

const toLead = () => sent.filter(m => m.chatId === LEAD_TG);
const toStaff = () => sent.filter(m => m.chatId === STAFF_TG);

test("Оповещения по стадиям воронки", async t => {
  await prisma.bot.create({ data: { id: "sales", modules: JSON.stringify(["sales"]), username: "sales_bot", managerTelegramId: STAFF_TG } });
  const staff = await prisma.user.create({ data: { firstName: "Менеджер", telegramId: STAFF_TG, isStaff: true } });
  const lead = await prisma.lead.create({
    data: { botId: "sales", telegramId: LEAD_TG, firstName: "Александр", status: "contacted", assigneeId: staff.id },
  });
  const opts = { adminName: "Тест" };

  await t.test("по умолчанию: одобрение — человеку пишем, без упоминания встречи", async () => {
    sent.length = 0;
    const r = await moveLead(lead.id, "approved", opts);
    assert.equal(r.ok, true);
    assert.equal(toLead().length, 1, "об одобрении человеку не сообщили");
    assert.doesNotMatch(toLead()[0].text, /основател/i, "резиденту рассказали про внутреннюю кухню");
  });

  await t.test("по умолчанию: встреча с основателями — человеку НЕ пишем", async () => {
    sent.length = 0;
    const r = await moveLead(lead.id, "meeting", { ...opts, meetingAt: new Date(Date.now() + 86_400_000) });
    assert.equal(r.ok, true);
    assert.equal(toLead().length, 0, "резиденту ушло сообщение о встрече с основателями");
    assert.equal(r.notified, undefined, "поле notified должно быть пустым — отправки не было");
  });

  await t.test("по умолчанию сотрудника при смене стадии не дёргаем", async () => {
    assert.equal(toStaff().length, 0);
  });

  await t.test("включили «сотруднику» у встречи — ответственному приходит уведомление", async () => {
    await prisma.pipelineColumn.create({ data: { key: "meeting", label: "Встреча с основателями", notifyResident: false, notifyStaff: true } });
    await prisma.lead.update({ where: { id: lead.id }, data: { status: "approved" } });
    sent.length = 0;
    await moveLead(lead.id, "meeting", { ...opts, meetingAt: new Date(Date.now() + 86_400_000) });
    assert.equal(toLead().length, 0, "резиденту всё равно не должно уходить");
    assert.equal(toStaff().length, 1, "сотрудник не получил уведомление");
    assert.match(toStaff()[0].text, /Александр/);
    assert.match(toStaff()[0].text, /Встреча с основателями/);
  });

  await t.test("переименовали стадию — новое имя в уведомлении и в колонках", async () => {
    await prisma.pipelineColumn.update({ where: { key: "meeting" }, data: { label: "Знакомство с командой" } });
    await prisma.lead.update({ where: { id: lead.id }, data: { status: "approved" } });
    sent.length = 0;
    await moveLead(lead.id, "meeting", { ...opts, meetingAt: new Date(Date.now() + 86_400_000) });
    assert.match(toStaff()[0].text, /Знакомство с командой/);
    assert.doesNotMatch(toStaff()[0].text, /основател/i);

    const cols = await loadColumns();
    assert.equal(cols.find(c => c.key === "meeting")?.label, "Знакомство с командой");
    // Остальные колонки — как в коде
    assert.equal(cols.find(c => c.key === "approved")?.label, "Одобрен");
  });

  await t.test("выключили «резиденту» у одобрения — человеку ничего не уходит", async () => {
    await prisma.pipelineColumn.create({ data: { key: "approved", label: "Одобрен", notifyResident: false, notifyStaff: false } });
    await prisma.lead.update({ where: { id: lead.id }, data: { status: "contacted" } });
    sent.length = 0;
    await moveLead(lead.id, "approved", opts);
    assert.equal(toLead().length, 0, "галочка снята, а сообщение ушло");
  });

  await t.test("резидент: включили «сотруднику» у внедрения — уведомление с причиной перевода", async () => {
    const user = await prisma.user.create({ data: { firstName: "Мария", telegramId: USER_TG, stage: "active", assigneeId: staff.id } });
    await prisma.pipelineColumn.create({ data: { key: "onboarding", label: "Внедрение", notifyResident: false, notifyStaff: true } });
    sent.length = 0;
    const r = await moveUser(user.id, "onboarding", opts);
    assert.equal(r.ok, true);
    assert.equal(sent.filter(m => m.chatId === USER_TG).length, 0, "резиденту не должно уходить — галочка снята");
    assert.equal(toStaff().length, 1);
    assert.match(toStaff()[0].text, /Мария/);
  });

  await t.test("пустое название возвращает кодовое", async () => {
    await prisma.pipelineColumn.update({ where: { key: "meeting" }, data: { label: "   " } });
    const cols = await loadColumns();
    assert.equal(cols.find(c => c.key === "meeting")?.label, "Встреча с основателями");
  });
});
