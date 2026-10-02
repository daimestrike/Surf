import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";

let directory = "";
let prisma: PrismaClient;
let groups: typeof import("../src/lib/club-groups");
const originalDatabaseUrl = process.env.DATABASE_URL;

test.before(async () => {
  const root = await realpath(tmpdir());
  directory = await mkdtemp(path.join(root, "wbsurf-club-groups-test-"));
  // Только новый временный SQLite; рабочая DATABASE_URL не используется.
  const databasePath = path.join(directory, "groups.db");
  await writeFile(databasePath, "", { flag: "wx" });
  process.env.DATABASE_URL = `file:${databasePath}`;
  await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"),
    "db", "push", "--skip-generate", "--schema", path.resolve("prisma/schema.prisma")], {
    env: { ...process.env }, timeout: 60000, maxBuffer: 1000000,
  });
  ({ prisma } = await import("../src/lib/prisma"));
  groups = await import("../src/lib/club-groups");
});

test.after(async () => {
  if (prisma) await prisma.$disconnect();
  if (directory) await rm(directory, { recursive: true, force: true });
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalDatabaseUrl;
});

async function fixture() {
  const user = await prisma.user.create({ data: { firstName: "Тестовый резидент" } });
  const first = await prisma.clubGroup.create({ data: { name: "Мастермайнд", kind: "mastermind" } });
  const second = await prisma.clubGroup.create({ data: { name: "Городская группа", kind: "city" } });
  return { user, first, second };
}

test("Добавление во вторую группу сохраняет первую и не меняет дату вступления", async () => {
  const { user, first, second } = await fixture();
  await groups.addUserToGroup(user.id, first.id, "Первое вступление");
  const before = await prisma.groupMembership.findFirstOrThrow({ where: { userId: user.id, groupId: first.id } });
  await groups.addUserToGroup(user.id, second.id, "Вторая группа");
  const active = await prisma.groupMembership.findMany({ where: { userId: user.id, to: null } });
  assert.equal(active.length, 2);
  const preserved = active.find(m => m.groupId === first.id)!;
  assert.equal(preserved.id, before.id);
  assert.equal(preserved.from.getTime(), before.from.getTime());
  assert.equal(preserved.note, "Первое вступление");
});

test("Повторное добавление в ту же группу не создаёт дубликаты", async () => {
  const { user, first } = await fixture();
  await groups.addUserToGroup(user.id, first.id);
  await groups.addUserToGroup(user.id, first.id);
  await groups.addUserToGroup(user.id, first.id);
  assert.equal(await prisma.groupMembership.count({ where: { userId: user.id, groupId: first.id } }), 1);
});

test("Выход из одной группы оставляет вторую и сохраняет закрытый период", async () => {
  const { user, first, second } = await fixture();
  await groups.addUserToGroup(user.id, first.id);
  await groups.addUserToGroup(user.id, second.id);
  await groups.removeUserFromGroup(user.id, first.id);
  const memberships = await prisma.groupMembership.findMany({ where: { userId: user.id } });
  assert.equal(memberships.length, 2);
  assert.ok(memberships.find(m => m.groupId === first.id)?.to);
  assert.equal(memberships.find(m => m.groupId === second.id)?.to, null);
});

test("Повторный выход не меняет историю, повторное вступление открывает новый период", async () => {
  const { user, first } = await fixture();
  await groups.addUserToGroup(user.id, first.id, "Вступление");
  await groups.removeUserFromGroup(user.id, first.id);
  const closed = await prisma.groupMembership.findFirstOrThrow({ where: { userId: user.id } });
  await groups.removeUserFromGroup(user.id, first.id);
  assert.equal((await prisma.groupMembership.findUniqueOrThrow({ where: { id: closed.id } })).to?.getTime(), closed.to?.getTime());
  await groups.addUserToGroup(user.id, first.id, "Возвращение");
  assert.equal(await prisma.groupMembership.count({ where: { userId: user.id } }), 2);
  const active = await prisma.groupMembership.findFirstOrThrow({ where: { userId: user.id, to: null } });
  assert.notEqual(active.id, closed.id);
  assert.equal(active.note, "Возвращение");
});

test("Удаление из чужой группы не затрагивает членства резидента или других людей", async () => {
  const { user, first, second } = await fixture();
  const other = await prisma.user.create({ data: { firstName: "Другой резидент" } });
  await groups.addUserToGroup(user.id, first.id);
  await groups.addUserToGroup(other.id, second.id);
  await groups.removeUserFromGroup(user.id, second.id);
  assert.equal(await prisma.groupMembership.count({ where: { userId: user.id, to: null } }), 1);
  assert.equal(await prisma.groupMembership.count({ where: { userId: other.id, to: null } }), 1);
});
