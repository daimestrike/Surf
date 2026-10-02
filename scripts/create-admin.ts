/**
 * Скрипт создания нового администратора.
 * Запуск: npx tsx scripts/create-admin.ts
 *
 * Или с параметрами:
 *   ADMIN_EMAIL=new@email.com ADMIN_PASS=mypassword ADMIN_ROLE=assistant npx tsx scripts/create-admin.ts
 */

import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import * as readline from "readline";

const prisma = new PrismaClient();

function ask(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => {
    rl.question(question, answer => { rl.close(); resolve(answer.trim()); });
  });
}

async function main() {
  console.log("\n─── Создание администратора Quantum Admin ───\n");

  const email    = process.env.ADMIN_EMAIL    || await ask("Email: ");
  const name     = process.env.ADMIN_NAME     || await ask("Имя: ");
  const password = process.env.ADMIN_PASS     || await ask("Пароль: ");
  const roleRaw  = process.env.ADMIN_ROLE     || await ask("Роль (super_admin / assistant) [assistant]: ");

  const role = ["super_admin", "assistant"].includes(roleRaw) ? roleRaw : "assistant";

  if (!email || !password) {
    console.error("❌ Email и пароль обязательны.");
    process.exit(1);
  }

  const existing = await prisma.admin.findUnique({ where: { email } });
  if (existing) {
    console.error(`❌ Администратор с email ${email} уже существует.`);
    process.exit(1);
  }

  const hash = await bcrypt.hash(password, 12);

  const admin = await prisma.admin.create({
    data: { email, name: name || email, password: hash, role },
  });

  console.log(`\n✅ Администратор создан!`);
  console.log(`   ID:    ${admin.id}`);
  console.log(`   Email: ${admin.email}`);
  console.log(`   Имя:   ${admin.name}`);
  console.log(`   Роль:  ${admin.role}\n`);
}

main().catch(console.error).finally(() => prisma.$disconnect());
