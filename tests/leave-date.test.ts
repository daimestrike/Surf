import test from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { moveUser } from "../src/lib/pipeline";
import { parseDayInput, todayDayInput } from "../src/lib/msk";

/**
 * Дата выхода из клуба задним числом.
 *
 * Раньше выход всегда ставился датой нажатия кнопки: человек ушёл в марте,
 * в панели это отметили в мае — и в карточке, и в составе групп навсегда
 * оставался май.
 */

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-leave-test[^/]*\.db$/);

const day = (s: string) => parseDayInput(s) as Date;

test("Дата выхода", async t => {
  const group = await prisma.clubGroup.create({ data: { name: "Мастермайнд 1" } });

  const resident = async (groupFrom?: Date) => {
    const u = await prisma.user.create({ data: { firstName: "Тест", telegramId: String(Math.random()).slice(2, 12), stage: "active" } });
    if (groupFrom) await prisma.groupMembership.create({ data: { userId: u.id, groupId: group.id, from: groupFrom } });
    return u;
  };

  await t.test("задним числом — дата сохраняется и попадает в журнал", async () => {
    const u = await resident(day("2026-01-10"));
    const r = await moveUser(u.id, "left", { adminName: "тест", reason: "Дорого", leftAt: day("2026-03-15") });
    assert.equal(r.ok, true);

    const after = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    assert.equal(after.stage, "left");
    assert.equal(after.status, "blocked");
    assert.equal(after.leftAt?.toISOString(), day("2026-03-15").toISOString());

    // Из группы вышел той же датой, а не днём нажатия
    const m = await prisma.groupMembership.findFirstOrThrow({ where: { userId: u.id } });
    assert.equal(m.to?.toISOString(), day("2026-03-15").toISOString());

    const log = await prisma.stageLog.findFirstOrThrow({ where: { userId: u.id, to: "left" } });
    assert.match(log.note, /Дата выхода: 15\.03\.2026/);
  });

  await t.test("выход раньше вступления в группу не делает участие отрицательным", async () => {
    const u = await resident(day("2026-04-01"));
    await moveUser(u.id, "left", { adminName: "тест", reason: "Дорого", leftAt: day("2026-03-15") });
    const m = await prisma.groupMembership.findFirstOrThrow({ where: { userId: u.id } });
    assert.equal(m.to?.toISOString(), day("2026-04-01").toISOString());
  });

  await t.test("без даты и с сегодняшней — сейчас", async () => {
    const before = Date.now();
    const a = await resident();
    await moveUser(a.id, "left", { adminName: "тест", reason: "Дорого" });
    const b = await resident();
    await moveUser(b.id, "left", { adminName: "тест", reason: "Дорого", leftAt: day(todayDayInput()) });
    for (const id of [a.id, b.id]) {
      const left = (await prisma.user.findUniqueOrThrow({ where: { id } })).leftAt!.getTime();
      assert.ok(left >= before && left <= Date.now(), "сегодняшний выход должен быть «сейчас»");
    }
  });

  await t.test("дату в будущем не принимаем", async () => {
    const u = await resident();
    const r = await moveUser(u.id, "left", { adminName: "тест", reason: "Дорого", leftAt: new Date(Date.now() + 3 * 86_400_000) });
    assert.equal(r.ok, false);
    assert.match(r.error ?? "", /будущем/);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).stage, "active");
  });

  await t.test("кривую дату из формы не принимаем", () => {
    assert.equal(parseDayInput("2026-02-31"), false);
    assert.equal(parseDayInput("15.03.2026"), false);
    assert.equal(parseDayInput(""), null);
  });
});
