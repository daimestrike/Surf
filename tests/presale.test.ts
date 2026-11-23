import test from "node:test";
import assert from "node:assert/strict";
import { Telegram } from "telegraf";
import type { Update } from "telegraf/types";
import { prisma } from "../src/lib/prisma";
import { createBot } from "../src/bot";
import { loadScreens } from "../src/lib/presale-content";
import type { BotConfig } from "../src/bot/types";

/**
 * Воронка знакомства с клубом в боте продаж.
 *
 * Сценарий живёт в базе: бот идёт по экранам в их порядке, а не по зашитой
 * последовательности. Поэтому и тест ходит так же — жмёт кнопку «дальше»
 * очередного блока, а не заранее известные названия шагов.
 *
 * Проверяем главное: человек проходит путь целиком, собранное по дороге
 * доезжает до заявки, а менеджер получает лид с контекстом — без роли, города
 * и запроса он начинает разговор вслепую, ради этого всё и делалось.
 */

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-presale-test[^/]*\.db$/);

const calls: { method: string; payload: Record<string, unknown> }[] = [];
// Сеть Telegram подменена: тест никогда не пишет реальным людям.
Telegram.prototype.callApi = (async (method: string, payload: Record<string, unknown>) => {
  calls.push({ method, payload });
  return { message_id: 1, chat: { id: 1, type: "private" }, date: 1 };
}) as typeof Telegram.prototype.callApi;

const BOT = "sales";
const MANAGER = "777";
const USER = 42;

const config: BotConfig = {
  id: BOT, token: "123:test", username: "sales_bot", displayName: "Продажи",
  modules: ["sales"], isPrimary: false, managerTelegramId: MANAGER,
  aiModel: "", aiPromptExtra: "", joinCode: "",
};

let seq = 100;
function startUpdate(text = "/start"): Update {
  return {
    update_id: seq++,
    message: {
      message_id: seq, date: 1,
      chat: { id: USER, type: "private" },
      from: { id: USER, is_bot: false, first_name: "Александр" },
      text,
      entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }],
    },
  } as unknown as Update;
}

function press(data: string): Update {
  return {
    update_id: seq++,
    callback_query: {
      id: String(seq), chat_instance: "t",
      from: { id: USER, is_bot: false, first_name: "Александр" },
      data,
      message: { message_id: 1, date: 1, chat: { id: USER, type: "private" }, text: "..." },
    },
  } as unknown as Update;
}

function contact(phone = "+7 918 000-00-00"): Update {
  return {
    update_id: seq++,
    message: {
      message_id: seq, date: 1,
      chat: { id: USER, type: "private" },
      from: { id: USER, is_bot: false, first_name: "Александр" },
      contact: { phone_number: phone, first_name: "Александр", user_id: USER },
    },
  } as unknown as Update;
}

/** Тексты, отправленные человеку */
const said = () =>
  calls
    .filter(c => (c.method === "sendMessage" || c.method === "sendPhoto") && String((c.payload as { chat_id?: unknown }).chat_id) === String(USER))
    .map(c => String((c.payload as { text?: unknown; caption?: unknown }).text ?? (c.payload as { caption?: unknown }).caption ?? ""));

/** Сообщения, ушедшие менеджеру */
const toManager = () =>
  calls
    .filter(c => c.method === "sendMessage" && String((c.payload as { chat_id?: unknown }).chat_id) === MANAGER)
    .map(c => String((c.payload as { text?: unknown }).text ?? ""));

/** Кнопки под последним сообщением человеку */
const buttons = (): string[] =>
  calls
    .filter(c => String((c.payload as { chat_id?: unknown }).chat_id) === String(USER))
    .flatMap(c => {
      const markup = (c.payload as { reply_markup?: { inline_keyboard?: Array<Array<{ callback_data?: string }>> } }).reply_markup;
      return (markup?.inline_keyboard ?? []).flat().map(b => String(b.callback_data ?? ""));
    });

const lead = () => prisma.lead.findUnique({ where: { botId_telegramId: { botId: BOT, telegramId: String(USER) } } });

/** Нажимает кнопку «дальше» из последнего сообщения. Возвращает false, если её нет */
async function goNext(bot: ReturnType<typeof createBot>): Promise<boolean> {
  const go = buttons().filter(b => b.startsWith("ps:go:")).pop();
  if (!go) return false;
  calls.length = 0;
  await bot.handleUpdate(press(go));
  return true;
}

test("Воронка знакомства с клубом", async t => {
  await prisma.presaleSettings.create({ data: { botId: BOT, replacePrevious: false, peopleCarousel: false } });
  await prisma.bot.create({
    data: { id: BOT, modules: JSON.stringify(["sales"]), managerTelegramId: MANAGER, username: "sales_bot" },
  });
  await prisma.presalePerson.create({
    data: { botId: BOT, name: "Пётр Сидоров", field: "Производство", role: "Собственник",
            competence: "операционная эффективность", useful: "поставит процессы", order: 1 },
  });

  const bot = createBot(config);
  bot.botInfo = { id: 2, is_bot: true, first_name: "Sales", username: "sales_bot", can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false };

  await t.test("сценарий заводится сам при первом обращении", async () => {
    assert.equal(await prisma.presaleScreen.count({ where: { botId: BOT } }), 0);
    const screens = await loadScreens(BOT);
    assert.ok(screens.length >= 10, `экранов слишком мало: ${screens.length}`);
    // Ключевые блоки на месте и в осмысленном порядке
    const keys = screens.map(s => s.key);
    assert.ok(keys.indexOf("intro") < keys.indexOf("people"), "люди раньше приветствия");
    assert.ok(keys.indexOf("people") < keys.indexOf("cta"), "приглашение раньше блока людей");
    assert.deepEqual(
      screens.filter(s => s.kind === "phone").length, 1, "экран телефона должен быть ровно один"
    );
  });

  await t.test("повторный засев не плодит экраны", async () => {
    const before = await prisma.presaleScreen.count({ where: { botId: BOT } });
    await loadScreens(BOT);
    assert.equal(await prisma.presaleScreen.count({ where: { botId: BOT } }), before);
  });

  await t.test("/start показывает знакомство, а не прайс", async () => {
    calls.length = 0;
    await bot.handleUpdate(startUpdate());
    const texts = said().join("\n");
    assert.match(texts, /окружение, где можно говорить на одном языке/);
    assert.doesNotMatch(texts, /Выберите подходящий вариант/, "показал прайс вместо знакомства");
    assert.equal((await lead())?.step, "intro");
  });

  await t.test("метка из ссылки сохраняется как источник", async () => {
    calls.length = 0;
    await bot.handleUpdate(startUpdate("/start instagram_okt"));
    assert.equal((await lead())?.source, "instagram_okt");
  });

  await t.test("проходим воронку до конца, отвечая на вопросы", async () => {
    calls.length = 0;
    await bot.handleUpdate(startUpdate());

    // Идём по кнопкам, отвечая на встречные вопросы. Ограничитель — на случай
    // зацикливания: воронка должна кончаться, а не крутиться вечно
    for (let guard = 0; guard < 30; guard++) {
      const all = buttons();
      const role = all.find(b => b.startsWith("ps:role:"));
      const city = all.find(b => b.startsWith("ps:city:"));
      const req = all.find(b => b.startsWith("ps:req:"));
      const answer = role ?? city ?? req;

      if (answer) {
        calls.length = 0;
        await bot.handleUpdate(press(answer));
        continue;
      }
      if (!(await goNext(bot))) break;
    }

    const l = await lead();
    assert.equal(l?.step, "phone", `воронка встала на шаге «${l?.step}»`);
    assert.ok(l?.role, "роль не записалась");
    assert.ok(l?.city, "город не записался");
    assert.ok(l?.request, "запрос не записался");
    assert.ok(l?.invitedAt, "не отмечено, что человек дошёл до приглашения");

    // Телефон просят кнопкой: по цифрам номера мы потом сверяем со списком резидентов
    assert.match(JSON.stringify(calls.map(c => c.payload)), /request_contact/);
  });

  await t.test("по дороге показали людей и не продавали", async () => {
    await prisma.lead.deleteMany({});
    calls.length = 0;
    await bot.handleUpdate(startUpdate());

    const seen: string[] = [];
    for (let guard = 0; guard < 30; guard++) {
      seen.push(...said());
      const all = buttons();
      const answer = all.find(b => /^ps:(role|city|req):/.test(b));
      if (answer) { calls.length = 0; await bot.handleUpdate(press(answer)); continue; }
      if (!(await goNext(bot))) break;
    }
    seen.push(...said());
    const texts = seen.join("\n");

    assert.match(texts, /Пётр Сидоров/, "блок «Люди» не показал резидента");
    assert.match(texts, /операционная эффективность/);
    assert.match(texts, /Мастермайнд/);
    assert.match(texts, /оказаться внутри/);
    // Формулировки, которые концепция прямо запрещает
    assert.doesNotMatch(texts, /купить резидентство|оставить заявку/i);
  });

  await t.test("после телефона — лид менеджеру со всем контекстом, без прайса", async () => {
    calls.length = 0;
    await bot.handleUpdate(contact());

    const l = await lead();
    assert.equal(l?.step, "done");
    assert.equal(l?.phoneDigits, "79180000000");

    const mgr = toManager().join("\n");
    assert.match(mgr, /Запрос приглашения|приглашени/i);
    assert.match(mgr, /Собственник|Топ-менеджер/);
    assert.match(mgr, /Краснодар|Другой город/);
    assert.doesNotMatch(said().join("\n"), /Выберите подходящий вариант/, "после приглашения показал прайс");
  });

  await t.test("текст блока правится в панели и сразу виден в боте", async () => {
    await prisma.presaleScreen.updateMany({
      where: { botId: BOT, key: "intro" },
      data: { text: "Совсем другой текст входа" },
    });
    await prisma.lead.deleteMany({});
    calls.length = 0;
    await bot.handleUpdate(startUpdate());
    assert.match(said().join("\n"), /Совсем другой текст входа/);
  });

  await t.test("выключенный блок пропускается", async () => {
    await prisma.presaleScreen.updateMany({
      where: { botId: BOT, key: "mission" }, data: { isActive: false },
    });
    const screens = await loadScreens(BOT);
    assert.ok(!screens.some(s => s.key === "mission"), "выключенный блок остался в сценарии");
  });

  await t.test("кнопка из старого сообщения не роняет бота", async () => {
    await prisma.lead.deleteMany({});
    calls.length = 0;
    await bot.handleUpdate(press("ps:go:такого-экрана-нет"));
    const texts = said().join("\n");
    assert.match(texts, /Этот шаг изменился/);
    // И человека вернули в начало, а не оставили в тупике
    assert.ok(buttons().length > 0, "после сброса не осталось ни одной кнопки");
  });

  await t.test("свои кнопки блока: каждая ведёт куда сказано", async () => {
    const screens = await loadScreens(BOT);
    const intro = screens.find(s => s.key === "intro")!;
    const mastermind = screens.find(s => s.key === "mastermind")!;
    const phone = screens.find(s => s.kind === "phone")!;
    const afterIntro = screens[screens.indexOf(intro) + 1];

    await prisma.presaleScreen.update({
      where: { id: intro.id },
      data: {
        buttons: JSON.stringify([
          { text: "Дальше", action: "next" },
          { text: "Сразу к форматам", action: "goto", target: mastermind.id },
          { text: "Оставить номер", action: "phone" },
          { text: "Сайт клуба", action: "url", target: "https://example.com/club" },
        ]),
      },
    });

    await prisma.lead.deleteMany({});
    calls.length = 0;
    await bot.handleUpdate(startUpdate());

    const kb = calls
      .filter(c => String((c.payload as { chat_id?: unknown }).chat_id) === String(USER))
      .map(c => (c.payload as { reply_markup?: { inline_keyboard?: Array<Array<Record<string, string>>> } }).reply_markup?.inline_keyboard)
      .find(Boolean) ?? [];

    // Каждая кнопка — своей строкой, в заданном порядке
    assert.equal(kb.length, 4, `кнопок ${kb.length}, ждали 4`);
    assert.equal(kb[0][0].text, "Дальше");
    assert.equal(kb[0][0].callback_data, `ps:go:${afterIntro.id}`, "«следующий» ведёт не к следующему");
    assert.equal(kb[1][0].callback_data, `ps:go:${mastermind.id}`, "«к блоку» ведёт не туда");
    assert.equal(kb[2][0].callback_data, `ps:go:${phone.id}`, "«телефон» ведёт не к телефону");
    assert.equal(kb[3][0].url, "https://example.com/club", "ссылка не стала url-кнопкой");
    assert.ok(!kb[3][0].callback_data, "у ссылки не должно быть callback");

    // Кнопка «к блоку» реально переводит на него
    calls.length = 0;
    await bot.handleUpdate(press(`ps:go:${mastermind.id}`));
    assert.match(said().join("\n"), /Мастермайнд/);
    assert.equal((await lead())?.step, "mastermind");
  });

  await t.test("без своих кнопок работает прежняя одиночная «дальше»", async () => {
    const screens = await loadScreens(BOT);
    const intro = screens.find(s => s.key === "intro")!;
    await prisma.presaleScreen.update({
      where: { id: intro.id }, data: { buttons: "[]", buttonLabel: "Поехали →" },
    });
    await prisma.lead.deleteMany({});
    calls.length = 0;
    await bot.handleUpdate(startUpdate());
    const b = buttons();
    assert.equal(b.length, 1, "ждали ровно одну кнопку");
    assert.equal(b[0], `ps:go:${screens[screens.indexOf(intro) + 1].id}`);
  });

  await t.test("кнопка на выключенный блок не заводит в тупик", async () => {
    const screens = await loadScreens(BOT, false);
    const intro = screens.find(s => s.key === "intro")!;
    const mission = screens.find(s => s.key === "mission")!;
    // mission выключен ещё раньше в этом же тесте — кнопка на него должна вести «дальше»
    await prisma.presaleScreen.update({
      where: { id: intro.id },
      data: { buttons: JSON.stringify([{ text: "К миссии", action: "goto", target: mission.id }]) },
    });
    await prisma.lead.deleteMany({});
    calls.length = 0;
    await bot.handleUpdate(startUpdate());
    const b = buttons();
    assert.equal(b.length, 1);
    assert.notEqual(b[0], `ps:go:${mission.id}`, "кнопка ведёт на выключенный блок");
    // Прибираем за собой
    await prisma.presaleScreen.update({ where: { id: intro.id }, data: { buttons: "[]" } });
  });

  await t.test("варианты ответа настраиваются: в заявку уходит подпись", async () => {
    const screens = await loadScreens(BOT);
    const role = screens.find(s => s.kind === "role")!;
    await prisma.presaleScreen.update({
      where: { id: role.id },
      data: {
        options: JSON.stringify([
          { key: "o0", label: "Владелец бизнеса" },
          { key: "o1", label: "Наёмный руководитель" },
          { key: "o2", label: "Инвестор" },
        ]),
      },
    });

    await prisma.lead.deleteMany({});
    calls.length = 0;
    await bot.handleUpdate(startUpdate());
    await goNext(bot);

    // В боте — ровно три своих варианта, в заданном порядке
    const b = buttons().filter(x => x.startsWith("ps:role:"));
    assert.deepEqual(b, ["ps:role:o0", "ps:role:o1", "ps:role:o2"]);
    const shown = JSON.stringify(calls.map(c => c.payload));
    assert.match(shown, /Инвестор/);
    assert.doesNotMatch(shown, /Топ-менеджер/, "встроенный вариант остался при своих");

    // Нажали третий — в заявке читаемая подпись, а не код
    calls.length = 0;
    await bot.handleUpdate(press("ps:role:o2"));
    assert.equal((await lead())?.role, "Инвестор");
    // И бот пошёл дальше сам
    assert.notEqual((await lead())?.step, "role");
  });

  await t.test("свой вариант у вопроса о запросе — со своим ответом бота", async () => {
    const screens = await loadScreens(BOT);
    const req = screens.find(s => s.kind === "request")!;
    await prisma.presaleScreen.update({
      where: { id: req.id },
      data: {
        options: JSON.stringify([
          { key: "a", label: "Выйти на новый рынок", answer: "Про рынки у нас есть кому рассказать." },
          { key: "b", label: "Найти партнёра", answer: "" },
        ]),
      },
    });
    await prisma.lead.deleteMany({});
    calls.length = 0;
    await bot.handleUpdate(startUpdate());
    // Доходим до вопроса о запросе
    for (let g = 0; g < 20; g++) {
      const all = buttons();
      if (all.some(x => x.startsWith("ps:req:"))) break;
      const ans = all.find(x => /^ps:(role|city):/.test(x));
      if (ans) { calls.length = 0; await bot.handleUpdate(press(ans)); continue; }
      if (!(await goNext(bot))) break;
    }
    calls.length = 0;
    await bot.handleUpdate(press("ps:req:a"));
    assert.equal((await lead())?.request, "Выйти на новый рынок");
    assert.match(said().join("\n"), /Про рынки у нас есть кому рассказать/);
  });

  await t.test("сценарий ветвится: у каждого варианта своё «куда дальше»", async () => {
    const screens = await loadScreens(BOT);
    const role = screens.find(s => s.kind === "role")!;
    const mastermind = screens.find(s => s.key === "mastermind")!;
    const phone = screens.find(s => s.kind === "phone")!;
    const afterRole = screens[screens.indexOf(role) + 1];

    await prisma.presaleScreen.update({
      where: { id: role.id },
      data: {
        options: JSON.stringify([
          { key: "a", label: "По порядку" },
          { key: "b", label: "Сразу к форматам", action: "goto", target: mastermind.id },
          { key: "c", label: "Хочу приглашение", action: "phone" },
        ]),
      },
    });

    // Вариант без действия — как раньше, к следующему
    await prisma.lead.deleteMany({});
    await bot.handleUpdate(startUpdate());
    await goNext(bot);
    calls.length = 0;
    await bot.handleUpdate(press("ps:role:a"));
    assert.equal((await lead())?.step, afterRole.key, "«по порядку» увёл не к следующему");

    // «К блоку» — перепрыгивает через город и всё остальное
    await prisma.lead.deleteMany({});
    await bot.handleUpdate(startUpdate());
    await goNext(bot);
    calls.length = 0;
    await bot.handleUpdate(press("ps:role:b"));
    assert.equal((await lead())?.step, "mastermind", "«к блоку» увёл не туда");
    assert.equal((await lead())?.role, "Сразу к форматам", "ответ при этом не записался");

    // «Телефон» — прямо к просьбе номера
    await prisma.lead.deleteMany({});
    await bot.handleUpdate(startUpdate());
    await goNext(bot);
    calls.length = 0;
    await bot.handleUpdate(press("ps:role:c"));
    assert.equal((await lead())?.step, phone.key, "«телефон» увёл не к телефону");
    assert.match(JSON.stringify(calls.map(c => c.payload)), /request_contact/);
  });

  await t.test("у вопроса о запросе кнопка после ответа ведёт туда, куда указано", async () => {
    const screens = await loadScreens(BOT);
    const req = screens.find(s => s.kind === "request")!;
    const phone = screens.find(s => s.kind === "phone")!;
    await prisma.presaleScreen.update({
      where: { id: req.id },
      data: {
        options: JSON.stringify([
          { key: "a", label: "Хочу внутрь", answer: "Тогда не будем тянуть.", action: "phone" },
          { key: "b", label: "Расскажите ещё", answer: "" },
        ]),
      },
    });
    await prisma.lead.deleteMany({});
    await bot.handleUpdate(startUpdate());
    for (let g = 0; g < 20; g++) {
      const all = buttons();
      if (all.some(x => x.startsWith("ps:req:"))) break;
      const ans = all.find(x => /^ps:(role|city):/.test(x));
      if (ans) { calls.length = 0; await bot.handleUpdate(press(ans)); continue; }
      if (!(await goNext(bot))) break;
    }
    calls.length = 0;
    await bot.handleUpdate(press("ps:req:a"));
    // Показан ответ, а кнопка под ним ведёт к телефону, а не к следующему по порядку
    assert.match(said().join("\n"), /не будем тянуть/);
    assert.deepEqual(buttons(), [`ps:go:${phone.id}`]);
  });

  await t.test("ветки: блок топ-менеджера собственник пропускает, а топ-менеджер видит", async () => {
    const screens = await loadScreens(BOT);
    const role = screens.find(s => s.kind === "role")!;
    const i = screens.indexOf(role);
    const topOnly = screens[i + 1];
    const afterBranch = screens[i + 2];
    await prisma.presaleScreen.update({
      where: { id: role.id },
      data: { options: JSON.stringify([{ key: "owner", label: "Собственник" }, { key: "top", label: "Топ-менеджер" }]) },
    });
    await prisma.presaleScreen.update({ where: { id: topOnly.id }, data: { showIf: JSON.stringify({ kind: "role", keys: ["top"] }) } });

    // Собственник: «дальше» после ответа перескакивает блок чужой ветки
    await prisma.lead.deleteMany({});
    await bot.handleUpdate(startUpdate());
    await goNext(bot);
    calls.length = 0;
    await bot.handleUpdate(press("ps:role:owner"));
    assert.equal((await lead())?.step, afterBranch.key, "собственник попал в блок топ-менеджера");

    // Топ-менеджер: свой блок видит
    await prisma.lead.deleteMany({});
    await bot.handleUpdate(startUpdate());
    await goNext(bot);
    calls.length = 0;
    await bot.handleUpdate(press("ps:role:top"));
    assert.equal((await lead())?.step, topOnly.key, "топ-менеджер не увидел свой блок");

    // Прибираем за собой
    await prisma.presaleScreen.update({ where: { id: topOnly.id }, data: { showIf: "" } });
  });

  await t.test("старая заявка с кодом читается по-прежнему", async () => {
    const { labelOf, ROLES } = await import("../src/lib/presale-shared");
    assert.equal(labelOf(ROLES, "owner"), "Собственник", "старый код не разрешился");
    assert.equal(labelOf(ROLES, "Инвестор"), "Инвестор", "новая подпись должна проходить как есть");
    assert.equal(labelOf(ROLES, null), "");
  });

  await t.test("нажатие на убранный вариант не роняет бота", async () => {
    const screens = await loadScreens(BOT);
    const role = screens.find(s => s.kind === "role")!;
    await prisma.presaleScreen.update({
      where: { id: role.id },
      data: { options: JSON.stringify([{ key: "x", label: "Да" }, { key: "y", label: "Нет" }]) },
    });
    await prisma.lead.deleteMany({});
    await bot.handleUpdate(startUpdate());
    calls.length = 0;
    // Кнопка из старого сообщения с уже несуществующим ключом
    await bot.handleUpdate(press("ps:role:o2"));
    assert.match(said().join("\n"), /Этот шаг изменился/);
    assert.equal((await lead())?.role, null, "несуществующий вариант записался в заявку");
    // Возвращаем встроенные варианты, чтобы не мешать соседним проверкам
    await prisma.presaleScreen.update({ where: { id: role.id }, data: { options: "[]" } });
    const req = screens.find(s => s.kind === "request")!;
    await prisma.presaleScreen.update({ where: { id: req.id }, data: { options: "[]" } });
  });

  await t.test("ссылка ?start=tariffs ведёт сразу в прайс", async () => {
    await prisma.tariff.create({ data: { title: "Год", price: 500000, period: "в год", isActive: true } });
    await prisma.lead.deleteMany({});
    calls.length = 0;
    await bot.handleUpdate(startUpdate("/start tariffs"));
    assert.match(said().join("\n"), /Выберите подходящий вариант/);
  });
});
