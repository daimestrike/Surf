import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const password = await bcrypt.hash("admin123", 10);

  await prisma.admin.upsert({
    where: { email: "admin@wbsurf.ru" },
    update: {},
    create: {
      email: "admin@wbsurf.ru",
      password,
      name: "Супер Администратор",
      role: "super_admin",
    },
  });

  await prisma.admin.upsert({
    where: { email: "assistant@wbsurf.ru" },
    update: {},
    create: {
      email: "assistant@wbsurf.ru",
      password: await bcrypt.hash("assist123", 10),
      name: "Ассистент",
      role: "assistant",
    },
  });

  const categories = [
    "Маркетинг",
    "Продажи",
    "Найм",
    "Управление",
    "Личная психология",
  ];

  for (const name of categories) {
    const cat = await prisma.knowledgeCategory.upsert({
      where: { id: name },
      update: {},
      create: { id: name, name },
    });

    await prisma.knowledgeCategory.upsert({
      where: { id: `${name}-sub1` },
      update: {},
      create: { id: `${name}-sub1`, name: "Подтема 1", parentId: cat.id },
    });

    await prisma.knowledgeCategory.upsert({
      where: { id: `${name}-sub2` },
      update: {},
      create: { id: `${name}-sub2`, name: "Подтема 2", parentId: cat.id },
    });
  }

  const eventCats = ["Бизнес-завтрак", "Падел", "Экскурсия"];
  for (const name of eventCats) {
    await prisma.eventCategory.upsert({
      where: { name },
      update: {},
      create: { name },
    });
  }

  console.log("Seed completed!");
  console.log("Admin: admin@wbsurf.ru / admin123");
  console.log("Assistant: assistant@wbsurf.ru / assist123");
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
